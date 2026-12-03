/**
 * Narration & Dialogue Formatter for SillyTavern
 *
 * After you send a message (and optionally after the AI replies), wraps narration in *asterisks* and spoken
 * dialogue in "double quotes". Formatting only: wording, punctuation and
 * sentence order are never changed. Existing markdown, quotes, asterisks,
 * code, HTML and macros are left alone, so running it twice is a no-op.
 *
 * Install: put this folder in
 *   SillyTavern/public/scripts/extensions/third-party/narration-dialogue-formatter/
 * (or data/<user>/extensions/narration-dialogue-formatter/) and reload.
 */

const MODULE = 'narration_dialogue_formatter';

const DEFAULTS = Object.freeze({
    enabled: true,
    formatUser: true,  // your own messages
    formatAi: false,   // character messages
    wrapNarration: true,
    wrapDialogue: true,
    perspective: 'third', // 'third' | 'first' | 'second'
});

/* ------------------------------------------------------------------ */
/* Heuristic tables                                                    */
/* ------------------------------------------------------------------ */

const TAG_VERBS = [
    'said', 'says', 'asked', 'asks', 'replied', 'replies', 'answered', 'answers',
    'whispered', 'whispers', 'murmured', 'murmurs', 'muttered', 'mutters',
    'shouted', 'shouts', 'yelled', 'yells', 'exclaimed', 'exclaims', 'added', 'adds',
    'continued', 'continues', 'responded', 'responds', 'breathed', 'breathes',
    'snapped', 'snaps', 'growled', 'growls', 'hissed', 'hisses', 'stammered',
    'stammers', 'called', 'calls', 'announced', 'announces', 'suggested', 'suggests',
    'offered', 'offers', 'demanded', 'demands', 'retorted', 'retorts', 'teased',
    'teases', 'admitted', 'admits', 'laughed', 'laughs', 'chuckled', 'chuckles',
    'whimpered', 'whimpers', 'cried', 'cries', 'begged', 'begs', 'pleaded', 'pleads',
    'insisted', 'insists', 'remarked', 'remarks', 'declared', 'declares', 'sighed',
    'sighs', 'groaned', 'groans', 'scoffed', 'scoffs',
].join('|');

// Subject of a dialogue tag: he / she / they / a capitalised name (first-person tags are ignored on purpose).
const SUBJ = "(?:[Hh]e|[Ss]he|[Tt]hey|[A-Z][\\p{L}'’-]+(?:\\s[A-Z][\\p{L}'’-]+)?)";

const TAG_START = new RegExp(`^${SUBJ}\\s+(?:\\p{L}+ly\\s+)?(?:${TAG_VERBS})\\b`, 'u');
const INLINE_TAG = new RegExp(
    `^(.+?[,?!…]+)(\\s+)(${SUBJ}\\s+(?:\\p{L}+ly\\s+)?(?:${TAG_VERBS})\\b[^.!?…]*[.!?…]*)$`,
    'u',
);

const HE_START = /^(?:he|she|they|his|her|their)(?:['’](?:s|d|ll))?\b/i;
const DET_START = /^(?:the|a|an|this|that|these|those|some|each|every)\b/i;
const YOU = /\b(?:you|your|yours|yourself|yourselves|y['’]all)\b/i;
const I_UP = /\bI\b/;
const WE = /\b(?:me|my|mine|myself|we|us|our|ours)\b|\blet['’]s\b/i;
const INTERJ = /^(?:well|oh|ah|aw|hey|hi|hello|yes|yeah|yep|yup|nope|no|okay|ok|hmm+|uh+|um+|wow|ugh|sure|fine|right|alright|oops|ouch|damn|huh|please|sorry|thanks)\b\s*[,.!?…-]/i;
const IMPER = /^(?:please|let['’]s|come on|look|listen|wait|stop|don['’]t|do not|never mind|thank you|thanks|sorry|excuse me|shut up|hold on)\b/i;
const Q_START = /^(?:what|why|how|where|when|who|whom|whose|which|can|could|would|should|will|shall|is|are|am|do|does|did|have|has|had|isn['’]t|aren['’]t|won['’]t|can['’]t|don['’]t|didn['’]t|wasn['’]t|weren['’]t)\b/i;
const ABBR = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc)\.$/;
const HAS_LETTER = /\p{L}/u;

// Spans that must never be touched (existing formatting, code, markup).
const PROTECT = new RegExp([
    '`[^`\\n]+`',
    '<[^>\\n]+>',
    '\\{\\{[^}\\n]+\\}\\}',
    'https?://\\S+',
    '!?\\[[^\\]\\n]*\\]\\([^)\\n]*\\)',
    '~~[^~]+~~',
    '\\*\\*\\*[^*]+\\*\\*\\*',
    '\\*\\*[^*]+\\*\\*',
    '\\*[^*]+\\*',
    '(?<![\\p{L}\\p{N}])_{1,2}[^_\\n]+_{1,2}(?![\\p{L}\\p{N}])',
    '"[^"]*"',
    '“[^”]*”',
    '«[^»]*»',
].join('|'), 'gu');

const STRAY = /[*"“”«»`<>]/;
const SKIP_LINE = /^\s*(?:#{1,6}\s|>|\||[-*_=]{3,}\s*$|[-+]\s|\d+[.)]\s|\[[^\]]*\]\s*$|\(?OOC\b)/i;

/* ------------------------------------------------------------------ */
/* Sentence handling                                                   */
/* ------------------------------------------------------------------ */

function splitSentences(text) {
    const raw = text.split(/(?<=[.!?…])(\s+)/);
    const out = [];
    for (let i = 0; i < raw.length; i += 2) {
        const t = raw[i];
        const ws = i > 0 ? raw[i - 1] : '';
        const prev = out[out.length - 1];
        const lowerContinuation = /^[a-z]/.test(t) && !TAG_START.test(t);
        if (prev && (ABBR.test(prev.t) || lowerContinuation)) {
            prev.t += ws + t;
        } else {
            out.push({ t, ws });
        }
    }
    return out;
}

function scoreSentence(s, perspective) {
    const t = s.trim();
    let score = 0;
    const end = (t.match(/[.!?…]+["')\]]*$/) || [''])[0];

    if (end.includes('?')) score += 1.5;
    if (end.includes('!')) score += 1.5;

    if (YOU.test(t)) score += perspective === 'second' ? 0 : perspective === 'first' ? 1 : 2;
    if (perspective !== 'first' && (I_UP.test(t) || WE.test(t))) score += 2;

    if (INTERJ.test(t) || IMPER.test(t)) score += 2;
    if (end.includes('?') && Q_START.test(t)) score += 1;

    if (HE_START.test(t)) score -= 2;
    else if (DET_START.test(t)) score -= 1;
    if (TAG_START.test(t)) score -= 3;

    return score;
}

function classify(items, perspective) {
    for (const it of items) {
        it.score = scoreSentence(it.t, perspective);
        it.tag = TAG_START.test(it.t);
    }
    items.forEach((cur, i) => {
        const prev = items[i - 1];
        const next = items[i + 1];
        let dlg = cur.score >= 2;
        if (!dlg && !cur.tag && !HE_START.test(cur.t)) {
            // A line followed by a tag, ending like speech, is almost certainly speech.
            if (next?.tag && /[,?!…]["')]*$/.test(cur.t) && cur.score >= 0) dlg = true;
            // Speech tends to continue across sentences.
            else if (prev?.dlg && cur.score >= 1) dlg = true;
        }
        if (cur.tag) dlg = false;
        cur.dlg = dlg;
    });
}

function wrapRun(run, cfg) {
    if (!HAS_LETTER.test(run.t)) return run.t;
    if (run.dlg) return cfg.wrapDialogue ? `"${run.t}"` : run.t;
    return cfg.wrapNarration ? `*${run.t}*` : run.t;
}

function formatLine(line, cfg) {
    const [, lead, core, trail] = line.match(/^(\s*)([\s\S]*?)(\s*)$/);
    if (!HAS_LETTER.test(core)) return line;

    // Split "Are you okay, he asked softly." into speech + tag.
    const items = [];
    for (const it of splitSentences(core)) {
        const m = it.t.match(INLINE_TAG);
        if (m && !HE_START.test(m[1]) && scoreSentence(m[1], cfg.perspective) >= 1.5) {
            items.push({ t: m[1], ws: it.ws }, { t: m[3], ws: m[2] });
        } else {
            items.push(it);
        }
    }

    classify(items, cfg.perspective);

    // Merge neighbours of the same kind into one run.
    const runs = [];
    for (const it of items) {
        const last = runs[runs.length - 1];
        if (last && last.dlg === it.dlg) last.t += it.ws + it.t;
        else runs.push({ dlg: it.dlg, t: it.t, ws: it.ws });
    }

    return lead + runs.map((r, i) => (i ? r.ws : '') + wrapRun(r, cfg)).join('') + trail;
}

/* ------------------------------------------------------------------ */
/* Paragraph / document handling                                       */
/* ------------------------------------------------------------------ */

function formatParagraph(par, cfg) {
    if (!HAS_LETTER.test(par)) return par;
    if (par.split('\n').some(l => SKIP_LINE.test(l))) return par;

    const segments = [];
    let last = 0;
    for (const m of par.matchAll(PROTECT)) {
        if (m.index > last) segments.push({ gap: true, text: par.slice(last, m.index) });
        segments.push({ gap: false, text: m[0] });
        last = m.index + m[0].length;
    }
    if (last < par.length) segments.push({ gap: true, text: par.slice(last) });

    // Unbalanced quotes/asterisks/backticks: too risky, leave the paragraph untouched.
    if (segments.some(s => s.gap && STRAY.test(s.text))) return par;

    return segments
        .map(s => (s.gap ? s.text.split('\n').map(l => formatLine(l, cfg)).join('\n') : s.text))
        .join('');
}

export function formatText(text, cfg) {
    // Fenced code blocks (including an unclosed one) are passed through untouched.
    const blocks = text.split(/(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$))/);
    return blocks
        .map((block, i) => {
            if (i % 2) return block;
            return block
                .split(/(\n\s*\n)/)
                .map((p, j) => (j % 2 ? p : formatParagraph(p, cfg)))
                .join('');
        })
        .join('');
}

/* ------------------------------------------------------------------ */
/* SillyTavern integration                                             */
/* ------------------------------------------------------------------ */

function getSettings() {
    const { extensionSettings } = SillyTavern.getContext();
    extensionSettings[MODULE] = Object.assign({}, DEFAULTS, extensionSettings[MODULE]);
    return extensionSettings[MODULE];
}

function applyToMessage(id, { save = true, force = false } = {}) {
    const ctx = SillyTavern.getContext();
    const cfg = getSettings();
    const msg = ctx.chat?.[id];
    if (!msg || msg.is_system || typeof msg.mes !== 'string') return false;
    if (!force && (msg.is_user ? !cfg.formatUser : !cfg.formatAi)) return false;

    let out;
    try {
        out = formatText(msg.mes, cfg);
    } catch (err) {
        console.error(`[${MODULE}] formatting failed, message left unchanged`, err);
        return false;
    }
    if (out === msg.mes) return false;

    msg.mes = out;
    if (Array.isArray(msg.swipes) && typeof msg.swipes[msg.swipe_id] === 'string') {
        msg.swipes[msg.swipe_id] = out;
    }
    try {
        ctx.updateMessageBlock?.(id, msg);
    } catch (err) {
        console.debug(`[${MODULE}] message block not rendered yet`, err);
    }
    if (save) ctx.saveChat?.();
    return true;
}

function onMessageReceived(id, type) {
    if (!getSettings().enabled || type === 'impersonate') return;
    applyToMessage(Number(id));
}

function onMessageSent(id) {
    // Fires after you send, before the message is drawn and sent to the model.
    if (!getSettings().enabled) return;
    applyToMessage(Number(id), { save: false });
}

function formatLastMessage() {
    const { chat } = SillyTavern.getContext();
    for (let i = chat.length - 1; i >= 0; i--) {
        if (!chat[i].is_system) {
            const changed = applyToMessage(i, { force: true });
            toastr.info(changed ? 'Last message formatted.' : 'Nothing to change.');
            return;
        }
    }
}

function buildSettingsUi() {
    const s = getSettings();
    const html = `
    <div class="ndf-settings">
        <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>Narration &amp; Dialogue Formatter</b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content">
                <label class="checkbox_label" for="ndf_enabled">
                    <input type="checkbox" id="ndf_enabled">
                    <span>Enabled</span>
                </label>
                <label class="checkbox_label" for="ndf_user">
                    <input type="checkbox" id="ndf_user">
                    <span>Format my messages</span>
                </label>
                <label class="checkbox_label" for="ndf_ai">
                    <input type="checkbox" id="ndf_ai">
                    <span>Format character messages</span>
                </label>
                <label class="checkbox_label" for="ndf_narration">
                    <input type="checkbox" id="ndf_narration">
                    <span>Wrap narration in *asterisks*</span>
                </label>
                <label class="checkbox_label" for="ndf_dialogue">
                    <input type="checkbox" id="ndf_dialogue">
                    <span>Wrap dialogue in "quotes"</span>
                </label>
                <label for="ndf_perspective">Narration perspective</label>
                <select id="ndf_perspective" class="text_pole">
                    <option value="third">Third person (he / she / they)</option>
                    <option value="second">Second person (you feel...)</option>
                    <option value="first">First person (I walk...)</option>
                </select>
                <div class="flex-container" style="margin-top:8px;">
                    <input id="ndf_format_last" class="menu_button" type="button" value="Format last message">
                </div>
                <small>Only changes asterisks and quotes. Wording is never altered.</small>
            </div>
        </div>
    </div>`;

    $('#extensions_settings2').append(html);

    $('#ndf_enabled').prop('checked', s.enabled).on('input', function () {
        getSettings().enabled = $(this).prop('checked');
        SillyTavern.getContext().saveSettingsDebounced();
    });
    $('#ndf_user').prop('checked', s.formatUser).on('input', function () {
        getSettings().formatUser = $(this).prop('checked');
        SillyTavern.getContext().saveSettingsDebounced();
    });
    $('#ndf_ai').prop('checked', s.formatAi).on('input', function () {
        getSettings().formatAi = $(this).prop('checked');
        SillyTavern.getContext().saveSettingsDebounced();
    });
    $('#ndf_narration').prop('checked', s.wrapNarration).on('input', function () {
        getSettings().wrapNarration = $(this).prop('checked');
        SillyTavern.getContext().saveSettingsDebounced();
    });
    $('#ndf_dialogue').prop('checked', s.wrapDialogue).on('input', function () {
        getSettings().wrapDialogue = $(this).prop('checked');
        SillyTavern.getContext().saveSettingsDebounced();
    });
    $('#ndf_perspective').val(s.perspective).on('change', function () {
        getSettings().perspective = String($(this).val());
        SillyTavern.getContext().saveSettingsDebounced();
    });
    $('#ndf_format_last').on('click', formatLastMessage);
}

jQuery(() => {
    const { eventSource, eventTypes } = SillyTavern.getContext();
    buildSettingsUi();
    eventSource.on(eventTypes.MESSAGE_RECEIVED, onMessageReceived);
    eventSource.on(eventTypes.MESSAGE_SENT, onMessageSent);
});
