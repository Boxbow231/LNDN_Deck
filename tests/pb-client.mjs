/**
 * Mini client HTTP PocketBase sans dépendance externe (Node 18+ fetch natif).
 * Reproduit fidèlement les appels effectués par le SDK JS frontend (web/js/**).
 */

export class PocketBaseError extends Error {
    constructor(status, message, data, method, path) {
        super(`[HTTP ${status}] ${method} ${path} — ${message}`);
        this.name = 'PocketBaseError';
        this.status = status;
        this.data = data;
        this.method = method;
        this.path = path;
    }
}

export class PbClient {
    constructor(baseUrl, token = '') {
        this.baseUrl = baseUrl.replace(/\/+$/, '');
        this.token = token;
        this.record = null;
    }

    async request(method, path, { query = null, body = null } = {}) {
        const url = new URL(`${this.baseUrl}${path}`);
        if (query) {
            for (const [k, v] of Object.entries(query)) {
                if (v !== undefined && v !== null && v !== '') {
                    url.searchParams.set(k, String(v));
                }
            }
        }

        const headers = {};
        if (this.token) {
            headers['Authorization'] = this.token;
        }
        if (body !== null) {
            headers['Content-Type'] = 'application/json';
        }

        let res;
        try {
            res = await fetch(url, {
                method,
                headers,
                body: body !== null ? JSON.stringify(body) : undefined,
            });
        } catch (err) {
            throw new Error(
                `Impossible de joindre PocketBase sur ${this.baseUrl} (${err.cause?.code || err.message}). ` +
                `Vérifiez que PocketBase est démarré ou définissez PB_URL.`
            );
        }

        const text = await res.text();
        let json = null;
        if (text) {
            try {
                json = JSON.parse(text);
            } catch {
                json = { raw: text };
            }
        }

        if (!res.ok) {
            const msg = json?.message || res.statusText || 'Erreur inconnue';
            throw new PocketBaseError(res.status, msg, json?.data || null, method, path);
        }

        return json;
    }

    async health() {
        return this.request('GET', '/api/health');
    }

    async authWithPassword(collection, identity, password) {
        const res = await this.request('POST', `/api/collections/${collection}/auth-with-password`, {
            body: { identity, password },
        });
        this.token = res.token;
        this.record = res.record;
        return res;
    }

    async authSuperuser(email, password) {
        // Compatible PocketBase v0.23+ (_superusers) et v0.22 (/api/admins)
        try {
            const res = await this.request('POST', '/api/collections/_superusers/auth-with-password', {
                body: { identity: email, password },
            });
            this.token = res.token;
            this.record = res.record;
            return res;
        } catch (err) {
            if (err instanceof PocketBaseError && err.status === 404) {
                const res = await this.request('POST', '/api/admins/auth-with-password', {
                    body: { identity: email, password },
                });
                this.token = res.token;
                this.record = res.admin;
                return res;
            }
            throw err;
        }
    }

    collection(name) {
        const base = `/api/collections/${name}/records`;
        return {
            list: (params = {}) =>
                this.request('GET', base, {
                    query: {
                        page: params.page ?? 1,
                        perPage: params.perPage ?? 200,
                        filter: params.filter,
                        sort: params.sort,
                        expand: params.expand,
                    },
                }),
            getFullList: async (params = {}) => {
                const res = await this.request('GET', base, {
                    query: {
                        page: 1,
                        perPage: 500,
                        filter: params.filter,
                        sort: params.sort,
                        expand: params.expand,
                    },
                });
                return res.items || [];
            },
            getFirstListItem: async (filter, params = {}) => {
                const res = await this.request('GET', base, {
                    query: {
                        page: 1,
                        perPage: 1,
                        filter,
                        expand: params.expand,
                    },
                });
                if (!res.items || res.items.length === 0) {
                    throw new PocketBaseError(404, 'The requested resource wasn\'t found.', null, 'GET', base);
                }
                return res.items[0];
            },
            getOne: (id, params = {}) =>
                this.request('GET', `${base}/${id}`, {
                    query: { expand: params.expand },
                }),
            create: (data, params = {}) =>
                this.request('POST', base, {
                    body: data,
                    query: { expand: params.expand },
                }),
            update: (id, data, params = {}) =>
                this.request('PATCH', `${base}/${id}`, {
                    body: data,
                    query: { expand: params.expand },
                }),
            delete: (id) =>
                this.request('DELETE', `${base}/${id}`),
        };
    }
}
