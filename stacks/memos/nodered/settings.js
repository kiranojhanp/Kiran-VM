/**
 * Node-RED settings for the Memos stack.
 *
 * The editor is protected by the credentials below. HTTP-in endpoints (the
 * Memos webhook) stay unauthenticated so Memos can deliver to them; they are
 * only reachable over the internal Docker network.
 */
module.exports = {
    uiPort: process.env.PORT || 1880,
    uiHost: "0.0.0.0",
    flowFile: "flows.json",
    credentialSecret: process.env.NODERED_CREDENTIAL_SECRET || false,
    functionExternalModules: true,
    functionGlobalContext: {
        crypto: require("crypto")
    },
    contextStorage: {
        default: { module: "localfilesystem" }
    },
    adminAuth: {
        type: "credentials",
        users: function (username) {
            if (username === (process.env.NODERED_ADMIN_USER || "admin")) {
                return Promise.resolve({ username: username, permissions: "*" });
            }
            return Promise.resolve(null);
        },
        authenticate: function (username, password) {
            if (
                username === (process.env.NODERED_ADMIN_USER || "admin") &&
                password === process.env.NODERED_ADMIN_PASSWORD
            ) {
                return Promise.resolve({ username: username, permissions: "*" });
            }
            return Promise.resolve(null);
        }
    },
    logging: {
        console: { level: "info", metrics: false, audit: false }
    },
    editorTheme: {
        projects: { enabled: false }
    }
};
