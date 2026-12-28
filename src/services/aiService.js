// src/services/aiService.js
//
// Talks to Google Gemini to extract a summary and action items from notes.
//
// Design notes:
//   - This is the ONLY file that knows Gemini exists. The controller calls
//     aiService.extract(content) and gets back { summary, tasks }. If we
//     later swap Gemini for another model, only this file changes.
//   - The model is asked for JSON, but we never trust that it obeyed:
//     we strip markdown fences if present, JSON.parse, retry once on
//     failure, then validate and sanitise every field.
//   - The owner guard is the anti-hallucination piece: if the model
//     returns an owner that does not appear in the source text, we
//     null it out. The prompt asks; this code enforces.
//   - We inject "today's date" into the prompt so relative dates like
//     "Friday" resolve against a real date. The model has no clock.

require('dotenv').config();

// Models to try, in order. On 503 (overloaded) or 404 (unavailable),
// we fall back to the next one. Other 4xx errors (400, 403) do NOT
// fall back — those indicate a problem with our request or key, not
// with model availability.
const MODEL_CANDIDATES = [
    'gemini-3.8-flash',
    'gemini-3.7-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash',
];

function apiUrlFor(model) {
    return `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
}

const SYSTEM_PROMPT = `You are an action-item extractor. You will be given unstructured notes (meeting notes, voice-note transcripts, or similar). Extract a short summary and a list of action items.

Return ONLY valid JSON, matching exactly this shape:
{
  "summary": "string - 1 to 3 sentences, plain prose, factual",
  "tasks": [
    {
      "description": "string - the action item, imperative form",
      "owner": "string or null - the person responsible, exactly as named in the text, or null",
      "due_date": "string or null - YYYY-MM-DD, or null"
    }
  ]
}

Rules:
1. The summary is 1 to 3 sentences. No preamble. Do not write "Here is the summary".
2. An action item is something a person must DO. A statement of fact is not a task.
3. owner must be the EXACT name or title as it appears in the text. If the text says "someone should..." or "we need to..." with no person named, owner is null. NEVER invent an owner. NEVER assume the speaker is the owner.
4. due_date must be YYYY-MM-DD. Resolve relative dates ("Friday", "next Monday", "end of month") against the date provided in the user message. If no date is stated, or it is vague ("soon", "when possible"), due_date is null. NEVER invent a date.
5. If a person is mentioned but not assigned a task, do not create a task for them.
6. If there are no action items, return "tasks": [].
7. Do not wrap the JSON in markdown code fences. Do not add commentary.`;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Extract JSON from a model response that might be wrapped in markdown fences
// like ```json ... ``` even though we asked for raw JSON.
function stripFences(text) {
    let t = text.trim();
    const fenceMatch = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    if (fenceMatch) t = fenceMatch[1].trim();
    return t;
}

// Validate a YYYY-MM-DD string and confirm it is a real calendar date.
// We check both the format and the round-trip (e.g. 2026-02-30 is not valid).
function isValidDate(value) {
    if (typeof value !== 'string') return false;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const d = new Date(value + 'T00:00:00Z');
    if (Number.isNaN(d.getTime())) return false;
    // Round-trip check: Date will roll 2026-02-30 to 2026-03-02; comparing
    // the ISO date back to the input catches that.
    return d.toISOString().slice(0, 10) === value;
}

// Anti-hallucination guard for owners.
// The model sometimes returns an owner whose name is mentioned nearby but
// who was NOT actually assigned the task. We only accept an owner if the
// exact string (case-insensitive) appears in the source text.
function ownerAppearsInSource(owner, sourceText) {
    if (typeof owner !== 'string') return false;
    const needle = owner.trim().toLowerCase();
    if (needle.length === 0) return false;
    return sourceText.toLowerCase().includes(needle);
}

// Sleep helper — used for retry backoff.
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// One call to the Gemini API. Returns the raw text of the first candidate.
// Retries transient failures (5xx, 429) up to MAX_RETRIES times with
// exponential backoff: 1s, 2s. Does NOT retry 4xx except 429 — 400/403/404
// are almost always permanent (bad request, bad key, bad model name).
// ---------------------------------------------------------------------------
async function callGemini(userPrompt) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        throw new Error(
            'GEMINI_API_KEY is not set. Put it in your .env file (project root).'
        );
    }

    const MAX_RETRIES_PER_MODEL = 1; // 1 retry = 2 attempts per model
    let lastErr = null;

    for (const model of MODEL_CANDIDATES) {
        for (let attempt = 0; attempt <= MAX_RETRIES_PER_MODEL; attempt++) {
            const response = await fetch(`${apiUrlFor(model)}?key=${encodeURIComponent(apiKey)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
                    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
                    generationConfig: {
                        responseMimeType: 'application/json',
                        temperature: 0.2,
                    },
                }),
            });

            if (response.ok) {
                const data = await response.json();
                const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
                if (typeof text !== 'string' || text.length === 0) {
                    throw new Error(
                        'Gemini returned no text. Raw response: ' + JSON.stringify(data).slice(0, 500)
                    );
                }
                return text;
            }

            const errBody = await response.text().catch(() => '');
            const err = new Error(
                `Gemini API error ${response.status} on ${model}: ${errBody.slice(0, 500)}`
            );
            err.status = response.status;
            lastErr = err;

            // 503 = overloaded → retry then fall back to next model.
            // 404 = model unavailable → fall back immediately.
            // 429 = rate limit → retry then fall back.
            // Other 4xx (400, 403) = our problem → fail fast, no fallback.
            const isPermanent = response.status >= 400 && response.status < 500
                && response.status !== 429;

            if (isPermanent) {
                throw err;
            }

            if (attempt < MAX_RETRIES_PER_MODEL) {
                const backoffMs = 1000 * Math.pow(2, attempt);
                console.warn(
                    `[aiService] ${model} returned ${response.status}; retrying in ${backoffMs}ms`
                );
                await sleep(backoffMs);
                continue;
            }

            // Exhausted retries for this model — move to the next one.
            console.warn(
                `[aiService] ${model} exhausted retries (last status ${response.status}); trying next model`
            );
            break;
        }
    }

    throw lastErr || new Error('All Gemini models failed');
}
// ---------------------------------------------------------------------------
// Parse + validate the model's JSON. Split out from the network call so we
// can retry just the call, not the validation.
// ---------------------------------------------------------------------------
function parseAndValidate(rawText, sourceText) {
    let parsed;
    try {
        parsed = JSON.parse(stripFences(rawText));
    } catch (err) {
        // Signal to caller: this response wasn't usable JSON.
        const e = new Error('AI returned invalid JSON: ' + err.message);
        e.code = 'INVALID_JSON';
        e.raw = rawText;
        throw e;
    }

    const summary =
        typeof parsed?.summary === 'string' ? parsed.summary.trim() : '';

    const rawTasks = Array.isArray(parsed?.tasks) ? parsed.tasks : [];
    const tasks = [];

    for (const t of rawTasks) {
        if (!t || typeof t !== 'object') continue;

        const description =
            typeof t.description === 'string' ? t.description.trim() : '';
        if (description.length === 0) continue; // a task with no description is useless

        // Owner: accept only if the string appears in the source.
        let owner = null;
        if (typeof t.owner === 'string' && t.owner.trim().length > 0) {
            if (ownerAppearsInSource(t.owner, sourceText)) {
                owner = t.owner.trim();
            } else {
                console.warn(
                    `[aiService] Dropped hallucinated owner "${t.owner}" for task "${description}"`
                );
            }
        }

        // Due date: must be a real YYYY-MM-DD.
        let due_date = null;
        if (typeof t.due_date === 'string' && t.due_date.trim().length > 0) {
            if (isValidDate(t.due_date.trim())) {
                due_date = t.due_date.trim();
            } else {
                console.warn(
                    `[aiService] Dropped invalid due_date "${t.due_date}" for task "${description}"`
                );
            }
        }

        tasks.push({ description, owner, due_date });
    }

    return { summary, tasks };
}

// ---------------------------------------------------------------------------
// Public API: extract(content) -> { summary, tasks }
// ---------------------------------------------------------------------------
async function extract(content) {
    if (typeof content !== 'string' || content.trim().length === 0) {
        throw new Error('extract() requires non-empty text');
    }

    const today = new Date().toISOString().slice(0, 10);
    const userPrompt =
        `Today is ${today}.\n\n` +
        `Resolve any relative dates in the notes against this date.\n\n` +
        `NOTES:\n"""\n${content}\n"""`;

    // First attempt
    let rawText = await callGemini(userPrompt);
    try {
        return parseAndValidate(rawText, content);
    } catch (err) {
        if (err.code !== 'INVALID_JSON') throw err;
        console.warn('[aiService] First response was not valid JSON; retrying once.');
    }

    // Retry once (Gemini occasionally returns prose or malformed JSON even
    // with responseMimeType set; one retry recovers most of those cases).
    rawText = await callGemini(userPrompt);
    return parseAndValidate(rawText, content);
}

// ---------------------------------------------------------------------------
// Text-mode variant of callGemini: same retry + model fallback logic, but
// no responseMimeType (we want plain prose for Q&A, not JSON).
// ---------------------------------------------------------------------------
async function callGeminiText(systemPrompt, userPrompt) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        throw new Error(
            'GEMINI_API_KEY is not set. Put it in your .env file (project root).'
        );
    }

    const MAX_RETRIES_PER_MODEL = 1;
    let lastErr = null;

    for (const model of MODEL_CANDIDATES) {
        for (let attempt = 0; attempt <= MAX_RETRIES_PER_MODEL; attempt++) {
            const response = await fetch(`${apiUrlFor(model)}?key=${encodeURIComponent(apiKey)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    systemInstruction: { parts: [{ text: systemPrompt }] },
                    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
                    generationConfig: { temperature: 0.2 },
                }),
            });

            if (response.ok) {
                const data = await response.json();
                const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
                if (typeof text !== 'string' || text.length === 0) {
                    throw new Error(
                        'Gemini returned no text. Raw response: ' + JSON.stringify(data).slice(0, 500)
                    );
                }
                return text.trim();
            }

            const errBody = await response.text().catch(() => '');
            const err = new Error(
                `Gemini API error ${response.status} on ${model}: ${errBody.slice(0, 500)}`
            );
            err.status = response.status;
            lastErr = err;

            const isPermanent =
                response.status >= 400 && response.status < 500 && response.status !== 429;
            if (isPermanent) throw err;

            if (attempt < MAX_RETRIES_PER_MODEL) {
                const backoffMs = 1000 * Math.pow(2, attempt);
                console.warn(
                    `[aiService] ${model} returned ${response.status}; retrying in ${backoffMs}ms`
                );
                await sleep(backoffMs);
                continue;
            }

            console.warn(
                `[aiService] ${model} exhausted retries (last status ${response.status}); trying next model`
            );
            break;
        }
    }

    throw lastErr || new Error('All Gemini models failed');
}

// ---------------------------------------------------------------------------
// askAboutNotes(question, contextText) -> string
// Answers a free-text question using stored notes + tasks as context.
// ---------------------------------------------------------------------------
async function askAboutNotes(question, contextText) {
    const today = new Date().toISOString().slice(0, 10);

    const systemPrompt = `You are a helpful assistant answering questions about the user's own notes and tasks. Answer ONLY from the context provided. If the answer is not in the context, say so clearly. Be concise (1 to 4 sentences). Do not invent facts. Today is ${today}.`;

    const userPrompt =
        `Context (the user's notes and tasks):\n"""\n${contextText}\n"""\n\n` +
        `Question: ${question}`;

    return await callGeminiText(systemPrompt, userPrompt);
}

module.exports = { extract, askAboutNotes };