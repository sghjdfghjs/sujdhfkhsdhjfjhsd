const keyInput = document.getElementById('keyInput');
const activateBtn = document.getElementById('activateBtn');
const lookupError = document.getElementById('lookupError');
const keyMask = document.getElementById('keyMask');
const keyStatusLine = document.getElementById('keyStatusLine');
const tokenLimitLine = document.getElementById('tokenLimitLine');
const tokenUsageLine = document.getElementById('tokenUsageLine');
const tokenRemainingLine = document.getElementById('tokenRemainingLine');
const dateLimitLine = document.getElementById('dateLimitLine');
const dateRemainingLine = document.getElementById('dateRemainingLine');
const configPreview = document.getElementById('configPreview');
const copyConfigBtn = document.getElementById('copyConfigBtn');

let latestConfigText = configPreview.textContent;

function formatNumber(value) {
    return Number(value || 0).toLocaleString('ru-RU');
}

function formatDate(value) {
    if (!value) return 'Без даты окончания';
    return new Date(value).toLocaleDateString('ru-RU');
}

function maskKey(key) {
    if (!key) return '******';
    if (key.length <= 10) return key;
    return `${key.slice(0, 6)}******`;
}

function resetError() {
    lookupError.textContent = '';
    lookupError.classList.add('hidden');
}

function setError(message) {
    lookupError.textContent = message;
    lookupError.classList.remove('hidden');
}

function renderKeyInfo(rawKey, payload) {
    const key = payload.key;
    const currentTokens = key.currentPeriod?.totalTokens || 0;
    const limit = key.monthlyTokenLimit;
    const remainingTokens = key.remainingTokens;
    const remainingDays = key.remainingDays;
    const isActive = key.status?.active;

    keyMask.textContent = maskKey(rawKey);
    keyStatusLine.innerHTML = isActive
        ? 'Ключ уже активирован <span class="success">✅</span>'
        : `Статус ключа: ${key.status?.message || 'неактивен'}`;

    tokenLimitLine.textContent = `Ваш лимит по токенам: ${limit != null ? formatNumber(limit) : 'безлимит'} ⚡`;
    tokenUsageLine.textContent = `Вы использовали ${formatNumber(currentTokens)}${limit != null ? `/${formatNumber(limit)}` : ''} токенов`;
    tokenRemainingLine.textContent = `Остаток ${remainingTokens != null ? formatNumber(remainingTokens) : 'без ограничений'}`;

    dateLimitLine.textContent = `Ваш лимит по дате: ${key.expiresAt ? formatDate(key.expiresAt) : 'не ограничен'}`;
    dateRemainingLine.textContent = key.expiresAt
        ? `Осталось ${remainingDays} ${remainingDays === 1 ? 'день' : 'дней'}`
        : 'Срок действия не ограничен';

    latestConfigText = payload.configText;
    configPreview.textContent = latestConfigText;
}

async function lookupKey() {
    const rawKey = keyInput.value.trim();
    if (!rawKey) {
        setError('Введите ключ');
        return;
    }

    resetError();
    activateBtn.disabled = true;

    try {
        const response = await fetch('/api/client-portal/lookup', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key: rawKey })
        });

        const data = await response.json();
        if (!response.ok || data.status !== 'ok') {
            throw new Error(data.error || 'Не удалось получить информацию по ключу');
        }

        renderKeyInfo(rawKey, data);
    } catch (error) {
        setError(error.message);
    } finally {
        activateBtn.disabled = false;
    }
}

activateBtn.addEventListener('click', lookupKey);
keyInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
        lookupKey();
    }
});

copyConfigBtn.addEventListener('click', async () => {
    try {
        await navigator.clipboard.writeText(latestConfigText);
        copyConfigBtn.textContent = 'Скопировано';
        setTimeout(() => {
            copyConfigBtn.textContent = 'Скопировать текст';
        }, 1600);
    } catch (_error) {
        copyConfigBtn.textContent = 'Ошибка копирования';
        setTimeout(() => {
            copyConfigBtn.textContent = 'Скопировать текст';
        }, 1600);
    }
});
