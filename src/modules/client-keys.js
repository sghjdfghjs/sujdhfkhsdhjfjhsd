import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

import { CLIENT_KEYS_PATH } from '../constants.js';
import { logger } from '../utils/logger.js';

const DATA_FILE = CLIENT_KEYS_PATH;
const DATA_DIR = path.dirname(DATA_FILE);

let state = { keys: [] };
let loaded = false;

function ensureLoaded() {
    if (loaded) return;

    try {
        if (!fs.existsSync(DATA_DIR)) {
            fs.mkdirSync(DATA_DIR, { recursive: true });
        }

        if (fs.existsSync(DATA_FILE)) {
            state = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
            if (!Array.isArray(state.keys)) {
                state = { keys: [] };
            }
        }
    } catch (error) {
        logger.error('[ClientKeys] Failed to load key store:', error.message);
        state = { keys: [] };
    }

    loaded = true;
}

function save() {
    ensureLoaded();

    try {
        fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2), 'utf8');
    } catch (error) {
        logger.error('[ClientKeys] Failed to save key store:', error.message);
        throw error;
    }
}

function hashKey(key) {
    return crypto.createHash('sha256').update(key).digest('hex');
}

function safeEqualString(a, b) {
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    if (left.length !== right.length) return false;
    return crypto.timingSafeEqual(left, right);
}

function getCurrentMonth() {
    return new Date().toISOString().slice(0, 7);
}

function ensurePeriod(keyRecord) {
    const month = getCurrentMonth();
    if (!keyRecord.period || keyRecord.period.month !== month) {
        keyRecord.period = {
            month,
            requestCount: 0,
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0
        };
    }
}

function sanitize(keyRecord) {
    ensurePeriod(keyRecord);

    return {
        id: keyRecord.id,
        name: keyRecord.name,
        keyPreview: keyRecord.keyPreview,
        enabled: keyRecord.enabled,
        createdAt: keyRecord.createdAt,
        expiresAt: keyRecord.expiresAt || null,
        lastUsedAt: keyRecord.lastUsedAt || null,
        lastRequestAt: keyRecord.lastRequestAt || null,
        monthlyTokenLimit: keyRecord.monthlyTokenLimit ?? null,
        metadata: keyRecord.metadata || {},
        totals: {
            requestCount: keyRecord.totals?.requestCount || 0,
            promptTokens: keyRecord.totals?.promptTokens || 0,
            completionTokens: keyRecord.totals?.completionTokens || 0,
            totalTokens: keyRecord.totals?.totalTokens || 0
        },
        currentPeriod: { ...keyRecord.period }
    };
}

function buildStatus(keyRecord) {
    const status = getEffectiveStatus(keyRecord);
    return {
        active: status.ok,
        reason: status.reason || null,
        message: status.ok ? 'Key is active' : status.message
    };
}

function findKeyRecordById(id) {
    ensureLoaded();
    return state.keys.find(key => key.id === id) || null;
}

function getEffectiveStatus(keyRecord) {
    if (!keyRecord.enabled) {
        return { ok: false, statusCode: 403, message: 'API key is disabled', reason: 'disabled' };
    }

    if (keyRecord.expiresAt && new Date(keyRecord.expiresAt).getTime() <= Date.now()) {
        return { ok: false, statusCode: 403, message: 'API key has expired', reason: 'expired' };
    }

    ensurePeriod(keyRecord);
    if (typeof keyRecord.monthlyTokenLimit === 'number' && keyRecord.monthlyTokenLimit >= 0) {
        if ((keyRecord.period.totalTokens || 0) >= keyRecord.monthlyTokenLimit) {
            return {
                ok: false,
                statusCode: 429,
                message: 'API key monthly token limit exceeded',
                reason: 'limit_exceeded'
            };
        }
    }

    return { ok: true };
}

function createKey({ name, expiresAt = null, monthlyTokenLimit = null, metadata = {} } = {}) {
    ensureLoaded();

    const id = `ck_${crypto.randomBytes(8).toString('hex')}`;
    const secret = `agp_${crypto.randomBytes(24).toString('hex')}`;
    const now = new Date().toISOString();
    const normalizedLimit = typeof monthlyTokenLimit === 'number' && monthlyTokenLimit >= 0
        ? Math.floor(monthlyTokenLimit)
        : null;

    const keyRecord = {
        id,
        name: name || id,
        keyHash: hashKey(secret),
        keyPreview: `${secret.slice(0, 10)}...${secret.slice(-4)}`,
        enabled: true,
        createdAt: now,
        expiresAt,
        lastUsedAt: null,
        lastRequestAt: null,
        monthlyTokenLimit: normalizedLimit,
        metadata: metadata && typeof metadata === 'object' ? metadata : {},
        totals: {
            requestCount: 0,
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0
        },
        period: {
            month: getCurrentMonth(),
            requestCount: 0,
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0
        }
    };

    state.keys.push(keyRecord);
    save();

    logger.info(`[ClientKeys] Created client key ${id} (${keyRecord.name})`);

    return {
        key: secret,
        record: sanitize(keyRecord)
    };
}

function listKeys() {
    ensureLoaded();
    return state.keys.map(sanitize);
}

function hasKeys() {
    ensureLoaded();
    return state.keys.length > 0;
}

function authenticateKey(rawKey) {
    ensureLoaded();
    const hashed = hashKey(rawKey);
    const keyRecord = state.keys.find(candidate => safeEqualString(candidate.keyHash, hashed));

    if (!keyRecord) {
        return { ok: false, statusCode: 401, message: 'Invalid or missing API key', reason: 'not_found' };
    }

    const status = getEffectiveStatus(keyRecord);
    if (!status.ok) {
        return status;
    }

    return {
        ok: true,
        key: sanitize(keyRecord),
        keyId: keyRecord.id
    };
}

function touchKey(id) {
    const keyRecord = findKeyRecordById(id);
    if (!keyRecord) return;

    ensurePeriod(keyRecord);
    keyRecord.lastUsedAt = new Date().toISOString();
    save();
}

function recordUsage(id, usage = {}) {
    const keyRecord = findKeyRecordById(id);
    if (!keyRecord) return;

    ensurePeriod(keyRecord);

    const promptTokens = Math.max(0, Number(usage.prompt_tokens || 0));
    const completionTokens = Math.max(0, Number(usage.completion_tokens || 0));
    const totalTokens = Math.max(0, Number(
        usage.total_tokens != null ? usage.total_tokens : promptTokens + completionTokens
    ));

    keyRecord.lastUsedAt = new Date().toISOString();
    keyRecord.lastRequestAt = keyRecord.lastUsedAt;

    keyRecord.totals.requestCount += 1;
    keyRecord.totals.promptTokens += promptTokens;
    keyRecord.totals.completionTokens += completionTokens;
    keyRecord.totals.totalTokens += totalTokens;

    keyRecord.period.requestCount += 1;
    keyRecord.period.promptTokens += promptTokens;
    keyRecord.period.completionTokens += completionTokens;
    keyRecord.period.totalTokens += totalTokens;

    save();
}

function updateKey(id, updates = {}) {
    const keyRecord = findKeyRecordById(id);
    if (!keyRecord) {
        throw new Error(`Client key ${id} not found`);
    }

    if (typeof updates.name === 'string' && updates.name.trim()) {
        keyRecord.name = updates.name.trim();
    }

    if (typeof updates.enabled === 'boolean') {
        keyRecord.enabled = updates.enabled;
    }

    if (updates.expiresAt === null || typeof updates.expiresAt === 'string') {
        keyRecord.expiresAt = updates.expiresAt;
    }

    if (updates.monthlyTokenLimit === null) {
        keyRecord.monthlyTokenLimit = null;
    } else if (typeof updates.monthlyTokenLimit === 'number' && updates.monthlyTokenLimit >= 0) {
        keyRecord.monthlyTokenLimit = Math.floor(updates.monthlyTokenLimit);
    }

    if (updates.metadata && typeof updates.metadata === 'object') {
        keyRecord.metadata = updates.metadata;
    }

    save();
    return sanitize(keyRecord);
}

function deleteKey(id) {
    ensureLoaded();
    const index = state.keys.findIndex(key => key.id === id);
    if (index === -1) {
        throw new Error(`Client key ${id} not found`);
    }

    const [removed] = state.keys.splice(index, 1);
    save();
    return sanitize(removed);
}

function getKey(id) {
    const keyRecord = findKeyRecordById(id);
    return keyRecord ? sanitize(keyRecord) : null;
}

function getKeyByRaw(rawKey) {
    ensureLoaded();
    const hashed = hashKey(rawKey);
    const keyRecord = state.keys.find(candidate => safeEqualString(candidate.keyHash, hashed));
    if (!keyRecord) return null;

    ensurePeriod(keyRecord);
    const sanitized = sanitize(keyRecord);
    const remainingTokens = typeof sanitized.monthlyTokenLimit === 'number'
        ? Math.max(0, sanitized.monthlyTokenLimit - (sanitized.currentPeriod?.totalTokens || 0))
        : null;
    const expiresAt = sanitized.expiresAt ? new Date(sanitized.expiresAt) : null;
    const remainingDays = expiresAt
        ? Math.max(0, Math.ceil((expiresAt.getTime() - Date.now()) / (24 * 60 * 60 * 1000)))
        : null;

    return {
        ...sanitized,
        status: buildStatus(keyRecord),
        remainingTokens,
        remainingDays
    };
}

export default {
    createKey,
    listKeys,
    hasKeys,
    authenticateKey,
    touchKey,
    recordUsage,
    updateKey,
    deleteKey,
    getKey,
    getKeyByRaw
};
