window.Components = window.Components || {};

window.Components.clientKeysManager = () => ({
    keys: [],
    loading: false,
    creating: false,
    savingId: '',
    deletingId: '',
    searchQuery: '',
    createdSecret: '',
    form: {
        name: '',
        monthlyTokenLimit: '',
        expiresAt: ''
    },

    init() {
        if (this.$store.global.settingsTab === 'keys') {
            this.fetchKeys();
        }

        this.$watch('$store.global.settingsTab', (tab, oldTab) => {
            if (tab === 'keys' && oldTab !== undefined) {
                this.fetchKeys();
            }
        });
    },

    get filteredKeys() {
        if (!this.searchQuery.trim()) {
            return this.keys;
        }

        const query = this.searchQuery.toLowerCase().trim();
        return this.keys.filter(key =>
            (key.name || '').toLowerCase().includes(query) ||
            (key.id || '').toLowerCase().includes(query) ||
            (key.keyPreview || '').toLowerCase().includes(query)
        );
    },

    normalizeKey(key) {
        return {
            ...key,
            nameInput: key.name || '',
            monthlyLimitInput: key.monthlyTokenLimit ?? '',
            expiresAtInput: key.expiresAt ? key.expiresAt.slice(0, 16) : ''
        };
    },

    async fetchKeys() {
        return await window.ErrorHandler.withLoading(async () => {
            const store = Alpine.store('global');
            const { response, newPassword } = await window.utils.request('/api/client-keys', {}, store.webuiPassword);
            if (newPassword) store.webuiPassword = newPassword;
            if (!response.ok) throw new Error('Failed to fetch client keys');

            const data = await response.json();
            this.keys = (data.keys || []).map(key => this.normalizeKey(key));
        }, this, 'loading', { errorMessage: 'Failed to load client keys' });
    },

    async createKey() {
        return await window.ErrorHandler.withLoading(async () => {
            const store = Alpine.store('global');
            const body = {
                name: this.form.name.trim() || undefined,
                monthlyTokenLimit: this.form.monthlyTokenLimit === '' ? null : Number(this.form.monthlyTokenLimit),
                expiresAt: this.form.expiresAt ? new Date(this.form.expiresAt).toISOString() : null
            };

            const { response, newPassword } = await window.utils.request(
                '/api/client-keys',
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body)
                },
                store.webuiPassword
            );
            if (newPassword) store.webuiPassword = newPassword;
            if (!response.ok) {
                const data = await response.json();
                throw new Error(data.error || 'Failed to create client key');
            }

            const data = await response.json();
            this.createdSecret = data.key || '';
            this.form = { name: '', monthlyTokenLimit: '', expiresAt: '' };
            store.showToast(store.t('keyCreatedCopyNow') || 'Key created', 'success');
            await this.fetchKeys();
        }, this, 'creating', { errorMessage: 'Failed to create client key' });
    },

    async saveKey(key) {
        this.savingId = key.id;
        try {
            const store = Alpine.store('global');
            const body = {
                name: key.nameInput.trim() || key.name,
                monthlyTokenLimit: key.monthlyLimitInput === '' ? null : Number(key.monthlyLimitInput),
                expiresAt: key.expiresAtInput ? new Date(key.expiresAtInput).toISOString() : null
            };

            const { response, newPassword } = await window.utils.request(
                `/api/client-keys/${encodeURIComponent(key.id)}`,
                {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body)
                },
                store.webuiPassword
            );
            if (newPassword) store.webuiPassword = newPassword;
            if (!response.ok) {
                const data = await response.json();
                throw new Error(data.error || 'Failed to update client key');
            }

            store.showToast('Client key updated', 'success');
            await this.fetchKeys();
        } catch (error) {
            window.ErrorHandler.showError('Failed to update client key', error);
        } finally {
            this.savingId = '';
        }
    },

    async toggleKey(key) {
        this.savingId = key.id;
        try {
            const store = Alpine.store('global');
            const { response, newPassword } = await window.utils.request(
                `/api/client-keys/${encodeURIComponent(key.id)}`,
                {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ enabled: !key.enabled })
                },
                store.webuiPassword
            );
            if (newPassword) store.webuiPassword = newPassword;
            if (!response.ok) {
                const data = await response.json();
                throw new Error(data.error || 'Failed to toggle client key');
            }

            store.showToast(`Client key ${!key.enabled ? 'enabled' : 'disabled'}`, 'success');
            await this.fetchKeys();
        } catch (error) {
            window.ErrorHandler.showError('Failed to toggle client key', error);
        } finally {
            this.savingId = '';
        }
    },

    async deleteKey(key) {
        if (!confirm(`Delete key "${key.name}"?`)) return;

        this.deletingId = key.id;
        try {
            const store = Alpine.store('global');
            const { response, newPassword } = await window.utils.request(
                `/api/client-keys/${encodeURIComponent(key.id)}`,
                { method: 'DELETE' },
                store.webuiPassword
            );
            if (newPassword) store.webuiPassword = newPassword;
            if (!response.ok) {
                const data = await response.json();
                throw new Error(data.error || 'Failed to delete client key');
            }

            store.showToast('Client key deleted', 'success');
            await this.fetchKeys();
        } catch (error) {
            window.ErrorHandler.showError('Failed to delete client key', error);
        } finally {
            this.deletingId = '';
        }
    },

    async copySecret(secret) {
        try {
            await navigator.clipboard.writeText(secret);
            Alpine.store('global').showToast('Copied', 'success');
        } catch (error) {
            window.ErrorHandler.showError('Failed to copy key', error);
        }
    },

    formatNumber(value) {
        return Number(value || 0).toLocaleString();
    },

    formatDate(value) {
        if (!value) return Alpine.store('global').t('neverUsed') || 'Never';
        return new Date(value).toLocaleString();
    }
});
