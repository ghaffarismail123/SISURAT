const { Pool } = require('pg');
require('dotenv').config();

const connectionString = process.env.DATABASE_URL || 'postgresql://postgres.rkhchvjpsouiimclpije:Gha085869123@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres';

// Buat pool global yang bertahan di scope lambda execution
let pool;
if (!global._pgPool) {
    global._pgPool = new Pool({
        connectionString: connectionString,
        ssl: { rejectUnauthorized: false },
        max: 20,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 5000,
        keepAlive: true
    });
}
pool = global._pgPool;

function convertSql(sql) {
    let index = 1;
    let newSql = sql.replace(/\?/g, () => `$${index++}`);
    newSql = newSql.replace(/strftime\('%Y-%m-%d',\s*([^)]+)\)/gi, "SUBSTRING($1 FROM 1 FOR 10)");
    newSql = newSql.replace(/strftime\('%m',\s*([^)]+)\)/gi, "SUBSTRING($1 FROM 6 FOR 2)");
    newSql = newSql.replace(/strftime\('%Y',\s*([^)]+)\)/gi, "SUBSTRING($1 FROM 1 FOR 4)");
    return newSql;
}

const db = {
    query: (text, params, callback) => {
        if (typeof params === 'function') {
            callback = params;
            params = [];
        }
        return pool.query(text, params, callback);
    },
    all: (sql, params, callback) => {
        if (typeof params === 'function') { callback = params; params = []; }
        pool.query(convertSql(sql), params || [], (err, res) => {
            if (callback) callback(err, res ? res.rows : []);
        });
    },
    get: (sql, params, callback) => {
        if (typeof params === 'function') { callback = params; params = []; }
        pool.query(convertSql(sql), params || [], (err, res) => {
            if (callback) callback(err, res ? res.rows[0] : null);
        });
    },
    run: (sql, params, callback) => {
        if (typeof params === 'function') { callback = params; params = []; }
        pool.query(convertSql(sql), params || [], function(err, res) {
            if (callback) callback.call({ changes: res ? res.rowCount : 0 }, err);
        });
    },
    prepare: (sql) => {
        const converted = convertSql(sql);
        return {
            run: (...args) => {
                let cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
                let params = Array.isArray(args[0]) ? args[0] : args;
                pool.query(converted, params, (err, res) => {
                    if (cb) cb(err);
                });
            },
            finalize: (cb) => { if (cb) cb(); }
        };
    },
    serialize: (fn) => { if (fn) fn(); }
};

module.exports = db;