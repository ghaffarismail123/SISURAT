const express = require('express');
const session = require('express-session');
const pgSession = require('connect-pg-simple')(session);
const bodyParser = require('body-parser');
const multer = require('multer');
const xlsx = require('xlsx');
const path = require('path');
const db = require('./database');

const app = express();
const PORT = process.env.PORT || 3000;

// Setup in-memory upload untuk Vercel Serverless
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(bodyParser.urlencoded({ extended: true, limit: '50mb' }));
app.use(bodyParser.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/img', express.static(path.join(__dirname, 'public/img')));
app.use('/img', express.static(path.join(__dirname, 'img')));

// Sesi Database PostgreSQL Supabase (Persisten 100% di Serverless Vercel)
app.use(session({
    store: new pgSession({
        pool: global._pgPool,
        tableName: 'session',
        createTableIfMissing: true
    }),
    secret: 'sisurat-bps-bangka-tengah-secret-2026',
    resave: false,
    saveUninitialized: false,
    cookie: {
        maxAge: 24 * 60 * 60 * 1000,
        secure: false,
        httpOnly: true,
        sameSite: 'lax'
    }
}));

// Helper query promise PostgreSQL Supabase
const queryAsync = async (sql, params = []) => {
    try {
        let paramIndex = 1;
        const pgSql = sql.replace(/\?/g, () => `$${paramIndex++}`);
        const res = await db.query(pgSql, params);
        if (Array.isArray(res)) return res;
        if (res && Array.isArray(res.rows)) return res.rows;
        return [];
    } catch (e) {
        console.error("Database queryAsync error:", e);
        return [];
    }
};

const getAsync = async (sql, params = []) => {
    try {
        let paramIndex = 1;
        const pgSql = sql.replace(/\?/g, () => `$${paramIndex++}`);
        const res = await db.query(pgSql, params);
        if (Array.isArray(res) && res.length > 0) return res[0];
        if (res && Array.isArray(res.rows) && res.rows.length > 0) return res.rows[0];
        return null;
    } catch (e) {
        console.error("Database getAsync error:", e);
        return null;
    }
};

// Helper Satker Berdasarkan Kolom Satker di Database Pegawai (Diperbaiki agar akurat mendeteksi Pangkal Pinang)
function getSatkerInfo(userSatker, asalUser) {
    const satkerStr = (userSatker || '').trim().toLowerCase();
    const asal = (asalUser || '').trim().toLowerCase();
    
    // Deteksi spesifik Kota Pangkal Pinang
    if (satkerStr.includes('pangkal pinang') || satkerStr.includes('pangkalpinang') || satkerStr.includes('1971') || asal.includes('bukit intan') || asal.includes('pangkal pinang')) {
        return { kode: '1971', nama: 'BADAN PUSAT STATISTIK KOTA PANGKAL PINANG', singkat: 'BPS KOTA PANGKAL PINANG', email: 'bps1971@bps.go.id' };
    } else if (satkerStr.includes('provinsi') || satkerStr.includes('babel') || asal.includes('provinsi')) {
        return { kode: '1900', nama: 'BADAN PUSAT STATISTIK PROVINSI KEP. BANGKA BELITUNG', singkat: 'BPS PROVINSI KEP. BANGKA BELITUNG', email: 'bps1900@bps.go.id' };
    } else if (satkerStr.includes('belitung timur') || satkerStr.includes('manggar')) {
        return { kode: '1906', nama: 'BADAN PUSAT STATISTIK KABUPATEN BELITUNG TIMUR', singkat: 'BPS KAB. BELITUNG TIMUR', email: 'bps1906@bps.go.id' };
    } else if (satkerStr.includes('belitung')) {
        return { kode: '1901', nama: 'BADAN PUSAT STATISTIK KABUPATEN BELITUNG', singkat: 'BPS KAB. BELITUNG', email: 'bps1901@bps.go.id' };
    } else if (satkerStr.includes('bangka selatan') || satkerStr.includes('toboali')) {
        return { kode: '1905', nama: 'BADAN PUSAT STATISTIK KABUPATEN BANGKA SELATAN', singkat: 'BPS KAB. BANGKA SELATAN', email: 'bps1905@bps.go.id' };
    } else if (satkerStr.includes('bangka barat') || satkerStr.includes('mentok')) {
        return { kode: '1903', nama: 'BADAN PUSAT STATISTIK KABUPATEN BANGKA BARAT', singkat: 'BPS KAB. BANGKA BARAT', email: 'bps1903@bps.go.id' };
    } else if (satkerStr.includes('bangka') && !satkerStr.includes('tengah') && !satkerStr.includes('selatan') && !satkerStr.includes('barat')) {
        return { kode: '1902', nama: 'BADAN PUSAT STATISTIK KABUPATEN BANGKA', singkat: 'BPS KAB. BANGKA', email: 'bps1902@bps.go.id' };
    } else {
        return { kode: '1904', nama: 'BADAN PUSAT STATISTIK KABUPATEN BANGKA TENGAH', singkat: 'BPS KABUPATEN BANGKA TENGAH', email: 'bps1904@bps.go.id' };
    }
}

// Middleware Real-Time Sinkronisasi Data Satker dari Database Pegawai
app.use(async (req, res, next) => {
    try {
        const userSess = (req.session && req.session.user) ? req.session.user : null;
        if (userSess && userSess.id) {
            // Ambil data terbaru langsung dari tabel pegawai berdasarkan ID login
            const freshUser = await getAsync(`SELECT * FROM pegawai WHERE id = ?`, [userSess.id]);
            if (freshUser) {
                req.session.user = {
                    ...userSess,
                    asal: freshUser.asal || userSess.asal,
                    satker: freshUser.satker || freshUser.jabatan || userSess.satker
                };
            }
        }
        const user = (req.session && req.session.user) ? req.session.user : null;
        res.locals.currentUser = user;
        res.locals.satkerInfo = getSatkerInfo(user ? user.satker : '', user ? user.asal : '');
    } catch (err) {
        res.locals.currentUser = null;
        res.locals.satkerInfo = getSatkerInfo('', '');
    }
    next();
});

// Middleware Proteksi Halaman
function requireAuth(req, res, next) {
    if (req.session && req.session.user && req.session.user.id) {
        return next();
    }
    res.redirect('/login');
}

// -------------------------------------------------------------
// ROUTES AUTENTIKASI: LOGIN & LOGOUT
// -------------------------------------------------------------
app.get('/login', (req, res) => {
    if (req.session && req.session.user && req.session.user.id) {
        return res.redirect('/');
    }
    res.render('login', { alert: req.query.msg || null });
});

// 3. Pastikan rute POST /login merekam kolom 'satker' dari tabel pegawai
app.post('/login', async (req, res) => {
    const { nip, password } = req.body;
    if (!nip || !password) {
        return res.render('login', { alert: 'NIP dan kata sandi wajib diisi.' });
    }

    try {
        const cleanNip = String(nip).trim();
        const row = await getAsync(`SELECT * FROM pegawai WHERE LOWER(TRIM(nip)) = LOWER(TRIM(?))`, [cleanNip]);
        
        if (!row) {
            return res.render('login', { alert: `NIP '${cleanNip}' tidak ditemukan dalam database pegawai.` });
        }

        const userPass = String(row.password || 'bps1904').trim();
        if (String(password).trim() !== userPass) {
            return res.render('login', { alert: 'Kata sandi yang Anda masukkan salah.' });
        }

        // Merekam satker dan asal dengan benar ke session
        req.session.user = {
            id: row.id,
            nama: row.nama,
            nip: row.nip,
            jabatan: row.jabatan,
            golongan: row.golongan,
            pangkat: row.pangkat,
            status: row.status,
            asal: row.asal || 'Koba',
            satker: row.satker || 'BPS Kabupaten Bangka Tengah',
            role: row.role || 'pegawai',
            foto: row.foto || null
        };

        req.session.save((err) => {
            if (err) {
                console.error("Session save error:", err);
                return res.render('login', { alert: 'Gagal menyimpan sesi login.' });
            }
            res.redirect('/');
        });
    } catch (err) {
        console.error("Login error:", err);
        res.render('login', { alert: `Terjadi kendala: ${err.message}` });
    }
});

app.get('/logout', (req, res) => {
    if (req.session) {
        req.session.destroy(() => {
            res.redirect('/login');
        });
    } else {
        res.redirect('/login');
    }
});

// -------------------------------------------------------------
// ROUTES PROFIL PENGGUNA
// -------------------------------------------------------------
app.get('/profil', requireAuth, async (req, res) => {
    try {
        const row = await getAsync(`SELECT * FROM pegawai WHERE id = ?`, [req.session.user.id]);
        res.render('profil', {
            user: row || req.session.user,
            currentPage: 'profil',
            alert: req.query.msg || null
        });
    } catch (e) {
        res.render('profil', { user: req.session.user, currentPage: 'profil', alert: null });
    }
});

app.post('/profil/update', requireAuth, upload.single('foto_profil'), async (req, res) => {
    try {
        const { nama, jabatan, golongan, pangkat } = req.body;
        const userId = req.session.user.id;
        let fotoData = req.session.user.foto || null;

        if (req.file) {
            const mimeType = req.file.mimetype || 'image/jpeg';
            fotoData = `data:${mimeType};base64,${req.file.buffer.toString('base64')}`;
        }

        const cleanNama = (nama || req.session.user.nama || '').trim();
        const cleanJabatan = (jabatan || req.session.user.jabatan || '').trim();
        const cleanGol = (golongan || req.session.user.golongan || '-').trim();
        const cleanPangkat = (pangkat || req.session.user.pangkat || '-').trim();

        await db.query(
            `UPDATE pegawai SET nama = $1, jabatan = $2, golongan = $3, pangkat = $4, foto = $5 WHERE id = $6`,
            [cleanNama, cleanJabatan, cleanGol, cleanPangkat, fotoData, userId]
        );

        req.session.user.nama = cleanNama;
        req.session.user.jabatan = cleanJabatan;
        req.session.user.golongan = cleanGol;
        req.session.user.pangkat = cleanPangkat;
        req.session.user.foto = fotoData;

        req.session.save(() => {
            res.redirect('/profil?msg=Profil+berhasil+diperbarui');
        });
    } catch (err) {
        console.error('Error update profil:', err);
        res.redirect('/profil?msg=Gagal+memperbarui+profil:+' + encodeURIComponent(err.message));
    }
});

app.post('/profil/change-password', requireAuth, async (req, res) => {
    const { old_password, new_password } = req.body;
    const userId = req.session.user.id;

    try {
        const row = await getAsync(`SELECT password FROM pegawai WHERE id = ?`, [userId]);
        const currentPass = (row && row.password) ? row.password : 'bps1904';
        if (old_password.trim() !== currentPass) {
            return res.redirect('/profil?msg=Kata+sandi+lama+tidak+sesuai');
        }

        await db.query(`UPDATE pegawai SET password = $1 WHERE id = $2`, [new_password.trim(), userId]);
        res.redirect('/profil?msg=Kata+sandi+berhasil+diubah');
    } catch (e) {
        res.redirect('/profil?msg=Gagal+mengubah+kata+sandi');
    }
});

// -------------------------------------------------------------
// DAFTAR JENIS SURAT & GENERATOR NOMOR
// -------------------------------------------------------------
const JENIS_SURAT = [
    { key: 'surat_tugas', name: 'Surat Tugas', view: 'surat_tugas' },
    { key: 'spd', name: 'SPD', view: 'spd' },
    { key: 'sk', name: 'SK Kegiatan', view: 'sk' },
    { key: 'sk_kpa', name: 'SK KPA', view: 'sk_kpa' },
    { key: 'sk_kgb', name: 'SK KGB', view: 'sk_kgb' },
    { key: 'sk_cuti', name: 'SK Cuti Besar', view: 'sk_cuti' },
    { key: 'surat_pbj_ppk', name: 'Surat PBJ & PPK', view: 'surat_pbj_ppk' },
    { key: 'form_permintaan', name: 'Form Permintaan', view: 'form_permintaan' },
    { key: 'bast', name: 'BAST', view: 'bast' },
    { key: 'bast2', name: 'BAST (MBG/Peta)', view: 'bast2' },
    { key: 'nota_dinas', name: 'Nota Dinas', view: 'nota_dinas' },
    { key: 'brs', name: 'BRS', view: 'brs' },
    { key: 'sop', name: 'SOP', view: 'sop' },
    { key: 'spk', name: 'SPK', view: 'spk' },
    { key: 'surat_lainnya', name: 'Lainnya...', view: 'surat_lainnya' }
];

async function generateNomorSurat(jenisSurat, kategori, tanggalSurat, indexOffset = 1) {
    const d = new Date(tanggalSurat);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const yyyy = d.getFullYear() || new Date().getFullYear();
    const kodeKp = (kategori && kategori.toLowerCase() === 'organik') ? 'KP.650' : 'KP.200';

    const row = await getAsync(`SELECT COUNT(*) as total FROM surat WHERE jenis_surat = ? AND SUBSTRING(tanggal_surat FROM 1 FOR 10) = ?`, [jenisSurat, tanggalSurat]);
    const currentTotal = row ? parseInt(row.total) || 0 : 0;
    const seqNumber = currentTotal + indexOffset;
    const ss = String(seqNumber).padStart(2, '0');
    return `B-${mm}${dd}${ss}/19040/${kodeKp}/${yyyy}`;
}

// -------------------------------------------------------------
// DASHBOARD
// -------------------------------------------------------------
app.get('/', requireAuth, async (req, res) => {
    const currentYear = req.query.ta || String(new Date().getFullYear());
    
    // Ambil satker user yang sedang login secara real-time
    if (req.session && req.session.user && req.session.user.id) {
        const freshUser = await getAsync(`SELECT * FROM pegawai WHERE id = ?`, [req.session.user.id]);
        if (freshUser) {
            req.session.user.satker = freshUser.satker || freshUser.jabatan || req.session.user.satker;
            req.session.user.asal = freshUser.asal || req.session.user.asal;
        }
    }
    const userSatker = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';

    try {
        const [rMasuk, rKeluar, rSPD, rowsJenis, monthlySurat] = await Promise.all([
            getAsync(`SELECT COUNT(*) as count FROM surat_masuk WHERE satker = $1 AND SUBSTRING(tanggal_masuk FROM 1 FOR 4) = $2`, [userSatker, String(currentYear)]),
            getAsync(`SELECT COUNT(*) as count FROM surat WHERE satker = $1 AND jenis_surat != 'spd' AND jenis_surat != 'form_permintaan' AND SUBSTRING(tanggal_surat FROM 1 FOR 4) = $2`, [userSatker, String(currentYear)]),
            getAsync(`SELECT COUNT(*) as total FROM surat WHERE satker = $1 AND jenis_surat = 'spd' AND SUBSTRING(tanggal_surat FROM 1 FOR 4) = $2`, [userSatker, String(currentYear)]),
            queryAsync(`SELECT jenis_surat, COUNT(*) as total FROM surat WHERE satker = $1 AND jenis_surat != 'form_permintaan' AND SUBSTRING(tanggal_surat FROM 1 FOR 4) = $2 GROUP BY jenis_surat`, [userSatker, String(currentYear)]),
            queryAsync(`
                SELECT SUBSTRING(tanggal_surat FROM 6 FOR 2) as bulan, COUNT(*) as total 
                FROM surat 
                WHERE satker = $1 AND jenis_surat != 'spd' AND jenis_surat != 'form_permintaan' AND SUBSTRING(tanggal_surat FROM 1 FOR 4) = $2
                GROUP BY bulan
            `, [userSatker, String(currentYear)])
        ]);

        const counts = {
            surat_tugas: 0, spd: rSPD ? parseInt(rSPD.total) || 0 : 0, sk: 0, sk_kpa: 0, sk_kgb: 0, sk_cuti: 0,
            surat_pbj_ppk: 0, bast: 0, bast2: 0, nota_dinas: 0, 
            brs: 0, sop: 0, spk: 0, surat_lainnya: 0
        };

        (rowsJenis || []).forEach(r => {
            let k = r.jenis_surat;
            if (k === 'spb') k = 'nota_dinas';
            if (counts.hasOwnProperty(k)) {
                counts[k] = parseInt(r.total) || 0;
            } else if (k !== 'spd') {
                counts.surat_lainnya += (parseInt(r.total) || 0);
            }
        });

        const totalSpdCount = rSPD ? parseInt(rSPD.total) || 0 : 0;
        const totalKeluarLain = rKeluar ? parseInt(rKeluar.count) || 0 : 0;
        const totalSemuaKeluar = totalKeluarLain + totalSpdCount;

        const monthLabels = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
        const monthValues = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

        (monthlySurat || []).forEach(r => {
            const mIndex = parseInt(r.bulan, 10) - 1;
            if (mIndex >= 0 && mIndex < 12) {
                monthValues[mIndex] += parseInt(r.total, 10) || 0;
            }
        });

        res.render('dashboard', {
            currentYear,
            totalMasuk: rMasuk ? parseInt(rMasuk.count) || 0 : 0,
            totalKeluar: totalSemuaKeluar,
            counts,
            trendData: { labels: monthLabels, values: monthValues },
            currentPage: 'dashboard'
        });
    } catch (err) {
        console.error("Dashboard error:", err);
        res.render('dashboard', {
            currentYear,
            totalMasuk: 0,
            totalKeluar: 0,
            counts: {},
            trendData: { labels: ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'], values: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
            currentPage: 'dashboard'
        });
    }
});

// Helper Tanggal
function parseExcelDate(val) {
    if (!val || String(val).trim() === '' || String(val).trim() === '-') return null;

    const num = Number(val);
    if (!isNaN(num) && num > 20000 && num < 70000) {
        const utc_days = Math.floor(num - 25569);
        const utc_value = utc_days * 86400;
        const date_info = new Date(utc_value * 1000);
        const yyyy = date_info.getFullYear();
        const mm = String(date_info.getMonth() + 1).padStart(2, '0');
        const dd = String(date_info.getDate()).padStart(2, '0');
        return `${yyyy}-${mm}-${dd}`;
    }

    const str = String(val).trim();
    if (str.includes('T')) return str.split('T')[0];
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
    
    if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(str)) {
        const p = str.split('/');
        return `${p[2]}-${p[1].padStart(2, '0')}-${p[0].padStart(2, '0')}`;
    }

    if (/^\d{1,2}-\d{1,2}-\d{4}$/.test(str)) {
        const p = str.split('-');
        return `${p[2]}-${p[1].padStart(2, '0')}-${p[0].padStart(2, '0')}`;
    }

    const parsed = new Date(str);
    return isNaN(parsed.getTime()) ? null : parsed.toISOString().split('T')[0];
}

function extractDateFromNomorSurat(noSurat) {
    if (!noSurat) return null;
    const clean = String(noSurat).trim();
    const match = clean.match(/^B?-?(\d{2})(\d{2})\d{2}\/.*\/(\d{4})$/i) || clean.match(/^(\d{2})(\d{2})\d{2}\/.*\/(\d{4})$/i);
    if (match) {
        const mm = match[1];
        const dd = match[2];
        const yyyy = match[3];
        if (parseInt(mm, 10) >= 1 && parseInt(mm, 10) <= 12 && parseInt(dd, 10) >= 1 && parseInt(dd, 10) <= 31) {
            return `${yyyy}-${mm}-${dd}`;
        }
    }
    return null;
}

// -------------------------------------------------------------
// ROUTES UMUM SURAT & SURAT TUGAS
// -------------------------------------------------------------
// -------------------------------------------------------------
// ROUTES UMUM SURAT & SURAT TUGAS
// -------------------------------------------------------------
// -------------------------------------------------------------
// ROUTES UMUM SURAT & SURAT TUGAS
// -------------------------------------------------------------
JENIS_SURAT.filter(item => item.key !== 'spd').forEach(item => {
    app.get(`/surat/${item.key}`, requireAuth, async (req, res) => {
        const userSatker = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';
        try {
            const [suratRows, pegawaiRows, klasRows, spdRows] = await Promise.all([
                queryAsync(`SELECT * FROM surat WHERE jenis_surat = $1 AND satker = $2 ORDER BY tanggal_surat DESC, id DESC`, [item.key, userSatker]),
                queryAsync(`SELECT * FROM pegawai WHERE satker = $1 ORDER BY nama ASC`, [userSatker]),
                queryAsync(`SELECT * FROM klasifikasi_arsip ORDER BY id ASC`),
                queryAsync(`SELECT * FROM surat WHERE jenis_surat = 'spd' AND satker = $1 ORDER BY tanggal_surat DESC, id DESC`, [userSatker])
            ]);

            res.render(item.view, {
                jenisKey: item.key,
                namaSurat: item.name,
                suratList: suratRows || [],
                pegawaiList: pegawaiRows || [],
                klasifikasiList: klasRows || [],
                spdList: spdRows || [],
                currentPage: item.key
            });
        } catch (err) {
            console.error(err);
            res.render(item.view, {
                jenisKey: item.key,
                namaSurat: item.name,
                suratList: [],
                pegawaiList: [],
                klasifikasiList: [],
                spdList: [],
                currentPage: item.key
            });
        }
    });

    // RUTE PENYIMPANAN SURAT UMUM (Mendukung Input Manual & Otomatis)
    app.post(`/surat/${item.key}/save-batch`, requireAuth, async (req, res) => {
        const { items } = req.body;
        const userSatker = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';

        if (!items || !Array.isArray(items) || items.length === 0) {
            return res.json({ success: false, message: 'Tidak ada data untuk disimpan.' });
        }

        try {
            let placeholders = [];
            let flatValues = [];
            let count = 1;

            for (const it of items) {
                const noSurat = (it.nomor_surat || '').trim();
                const tglSurat = it.tanggal_surat || null;
                const kategori = it.kategori || 'Organik';
                const penerima = (it.penerima || '').trim();
                const tujuan = (it.tujuan || it.tentang || '-').trim();
                const wilayah = (it.wilayah_tugas || '-').trim();
                const anggaran = (it.anggaran_kode || '-').trim();
                const tglKegiatan = (it.tanggal_kegiatan || '-').trim();
                const penandatangan = (it.penandatangan || 'Kepala BPS Kabupaten Bangka Tengah').trim();

                placeholders.push(`($${count}, $${count+1}, $${count+2}, $${count+3}, $${count+4}, $${count+5}, $${count+6}, $${count+7}, $${count+8}, $${count+9}, $${count+10})`);
                flatValues.push(
                    item.key,
                    noSurat,
                    tglSurat,
                    kategori,
                    penerima,
                    tujuan,
                    wilayah,
                    anggaran,
                    tglKegiatan,
                    penandatangan,
                    userSatker
                );
                count += 11;
            }

            await db.query(
                `INSERT INTO surat (jenis_surat, nomor_surat, tanggal_surat, kategori, penerima, tujuan, wilayah_tugas, anggaran_kode, tanggal_kegiatan, penandatangan, satker) VALUES ${placeholders.join(', ')} ON CONFLICT DO NOTHING`,
                flatValues
            );

            res.json({ success: true, message: `${items.length} surat berhasil disimpan.` });
        } catch (e) {
            console.error(`Error save-batch ${item.key}:`, e);
            res.json({ success: false, message: e.message });
        }
    });
});

app.post('/surat/surat_tugas/delete-multiple', requireAuth, async (req, res) => {
    let ids = req.body.ids;
    if (!ids) return res.redirect('/surat/surat_tugas');
    if (!Array.isArray(ids)) ids = [ids];

    const cleanIds = ids.map(id => parseInt(id, 10)).filter(id => !isNaN(id) && id > 0);
    if (cleanIds.length === 0) return res.redirect('/surat/surat_tugas');

    try {
        await db.query(`DELETE FROM surat WHERE id = ANY($1::int[]) AND jenis_surat = 'surat_tugas'`, [cleanIds]);
        if (req.xhr || req.headers.accept?.includes('json')) {
            res.json({ success: true, count: cleanIds.length });
        } else {
            res.redirect('/surat/surat_tugas?msg=Data+surat+tugas+berhasil+dihapus');
        }
    } catch (e) {
        console.error("Error delete-multiple surat_tugas:", e);
        res.status(500).json({ success: false, message: e.message });
    }
});

app.post('/surat/:jenis/delete/:id', requireAuth, async (req, res) => {
    const { jenis, id } = req.params;
    try {
        await db.query(`DELETE FROM surat WHERE id = $1 AND jenis_surat = $2`, [parseInt(id, 10), jenis]);
        res.redirect(`/surat/${jenis}?msg=Data+berhasil+dihapus`);
    } catch (e) {
        console.error("Error delete surat:", e);
        res.redirect(`/surat/${jenis}?msg=Gagal+menghapus+data`);
    }
});

app.post('/surat/:jenis/edit/:id', requireAuth, async (req, res, next) => {
    const { jenis, id } = req.params;
    if (jenis === 'spd') return next();

    const { nomor_surat, tanggal_surat, kategori, penerima, tujuan, wilayah_tugas, anggaran_kode, tanggal_kegiatan, penandatangan } = req.body;

    try {
        const sql = `UPDATE surat SET nomor_surat = $1, tanggal_surat = $2, kategori = $3, penerima = $4, tujuan = $5, wilayah_tugas = $6, anggaran_kode = $7, tanggal_kegiatan = $8, penandatangan = $9 WHERE id = $10 AND jenis_surat = $11`;
        await db.query(sql, [
            nomor_surat.trim(),
            tanggal_surat,
            kategori || 'Organik',
            penerima ? penerima.trim() : '-',
            tujuan ? tujuan.trim() : '-',
            wilayah_tugas ? wilayah_tugas.trim() : '-',
            anggaran_kode ? anggaran_kode.trim() : '-',
            tanggal_kegiatan ? tanggal_kegiatan.trim() : '-',
            penandatangan || 'Kepala BPS Kabupaten Bangka Tengah',
            parseInt(id, 10),
            jenis
        ]);
        res.redirect(`/surat/${jenis}?msg=Surat+berhasil+diperbarui`);
    } catch (e) {
        console.error("Error edit umum:", e);
        res.redirect(`/surat/${jenis}?msg=Gagal+memperbarui+surat`);
    }
});

app.post('/surat/:jenis/import', requireAuth, upload.single('file_excel'), async (req, res) => {
    const { jenis } = req.params;
    if (!req.file) return res.redirect(`/surat/${jenis}`);

    try {
        const workbook = xlsx.read(req.file.buffer, { type: 'buffer', cellDates: false });
        const sheetName = workbook.SheetNames[0];
        const rows = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: '' });

        const validRows = [];
        for (let i = 1; i < rows.length; i++) {
            const r = rows[i];
            if (!r || r.length === 0) continue;

            const noSurat = String(r[0] || '').trim();
            if (noSurat) {
                const tgl = parseExcelDate(r[1]) || extractDateFromNomorSurat(noSurat) || null;
                const kategori = String(r[2] || '').trim() || 'Organik';
                const penerima = String(r[3] || '').trim() || '-';
                const tujuan = String(r[4] || '').trim() || '-';
                const wilayah = String(r[5] || '').trim() || '-';
                const anggaran = String(r[6] || '').trim() || '-';
                const tglKegiatan = String(r[7] || '').trim() || '-';
                const penandatangan = String(r[8] || '').trim() || 'Kepala BPS Kabupaten Bangka Tengah';

                validRows.push([jenis, noSurat, tgl, kategori, penerima, tujuan, wilayah, anggaran, tglKegiatan, penandatangan]);
            }
        }

        if (validRows.length > 0) {
            let placeholders = [];
            let flatValues = [];
            let count = 1;
            validRows.forEach(row => {
                placeholders.push(`($${count}, $${count+1}, $${count+2}, $${count+3}, $${count+4}, $${count+5}, $${count+6}, $${count+7}, $${count+8}, $${count+9})`);
                flatValues.push(...row);
                count += 10;
            });
            await db.query(`INSERT INTO surat (jenis_surat, nomor_surat, tanggal_surat, kategori, tujuan, anggaran_kode, penerima, wilayah_tugas, tanggal_kegiatan, penandatangan) VALUES ${placeholders.join(', ')} ON CONFLICT DO NOTHING`, flatValues);
        }

        res.redirect(`/surat/${jenis}?msg=Berhasil+mengimpor+${validRows.length}+data`);
    } catch (e) {
        console.error(`Error import Excel ${jenis}:`, e);
        res.redirect(`/surat/${jenis}?msg=Gagal+impor`);
    }
});

// ==========================================
// RUTE EXPORT EXCEL SURAT (Per Satker Masing-masing)
// ==========================================
app.get('/surat/:jenis/export-excel', requireAuth, async (req, res) => {
    const jenisSurat = req.params.jenis;
    const userSatker = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';
    try {
        // Pastikan terfilter spesifik berdasarkan jenis surat DAN satker yang sedang login
        const rows = await queryAsync(`SELECT * FROM surat WHERE jenis_surat = $1 AND satker = $2 ORDER BY id DESC`, [jenisSurat, userSatker]);
        
        const worksheet = XLSX.utils.json_to_sheet(rows);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "Data Surat");

        const excelBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' });

        res.setHeader('Content-Disposition', `attachment; filename="Data_Surat_${jenisSurat}_${userSatker.replace(/\s+/g, '_')}.xlsx"`);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.send(excelBuffer);
    } catch (e) {
        console.error("Error export surat:", e);
        res.status(500).send("Gagal mengeksport data surat: " + e.message);
    }
});

app.post('/surat/:jenis/reset-all', requireAuth, async (req, res) => {
    const { jenis } = req.params;
    const { password } = req.body;

    const cleanPass = String(password || '').trim();
    if (cleanPass !== '9999' && cleanPass !== '0000') {
        return res.json({ success: false, message: 'Sandi keamanan salah!' });
    }

    try {
        await db.query(`DELETE FROM surat WHERE jenis_surat = $1`, [jenis]);
        res.json({ success: true });
    } catch (e) {
        console.error(`Error reset universal ${jenis}:`, e);
        res.json({ success: false, message: e.message });
    }
});

// -------------------------------------------------------------
// ROUTE MODUL KHUSUS SPD
// -------------------------------------------------------------
function formatRentangTanggalVerbal(tglMulaiStr, tglSelesaiStr) {
    if (!tglMulaiStr) return '-';
    if (!tglSelesaiStr || tglMulaiStr === tglSelesaiStr) {
        const d = new Date(tglMulaiStr);
        if (isNaN(d.getTime())) return tglMulaiStr;
        const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
        return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
    }

    const d1 = new Date(tglMulaiStr);
    const d2 = new Date(tglSelesaiStr);

    if (isNaN(d1.getTime()) || isNaN(d2.getTime())) {
        return `${tglMulaiStr} s.d ${tglSelesaiStr}`;
    }

    const day1 = d1.getDate();
    const day2 = d2.getDate();
    const month1 = d1.getMonth();
    const month2 = d2.getMonth();
    const year1 = d1.getFullYear();
    const year2 = d2.getFullYear();

    const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

    if (month1 !== month2 || year1 !== year2) {
        return `${day1} ${months[month1]} - ${day2} ${months[month2]} ${year2}`;
    }

    return `${day1} - ${day2} ${months[month1]} ${year1}`;
}

app.get('/surat/spd', requireAuth, async (req, res) => {
    const userSatker = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';
    try {
        const [spdList, pegawaiList, suratTugasList] = await Promise.all([
            queryAsync(`SELECT * FROM surat WHERE jenis_surat = 'spd' AND satker = $1 ORDER BY tanggal_surat DESC, id DESC`, [userSatker]),
            queryAsync(`SELECT * FROM pegawai WHERE satker = $1 ORDER BY nama ASC`, [userSatker]),
            queryAsync(`SELECT * FROM surat WHERE jenis_surat = 'surat_tugas' AND satker = $1 ORDER BY tanggal_surat DESC, id DESC`, [userSatker]) // <--- Tambahkan query Surat Tugas
        ]);

        res.render('spd', {
            spdList: spdList || [],
            pegawaiList: pegawaiList || [],
            suratTugasList: suratTugasList || [], // <--- Kirim ke view
            currentPage: 'spd',
            currentUser: req.session.user
        });
    } catch (e) {
        res.render('spd', { spdList: [], pegawaiList: [], suratTugasList: [], currentPage: 'spd', currentUser: req.session.user });
    }
});

app.post('/surat/spd/review', requireAuth, async (req, res) => {
    const { jumlah, tanggal_surat, kategori, maksud_tujuan, anggaran_kode, pejabat_ppk, items } = req.body;
    const count = parseInt(jumlah) || 1;
    const year = new Date(tanggal_surat).getFullYear() || 2026;

    try {
        const previewList = [];
        for (let i = 0; i < count; i++) {
            const it = (items && items[i]) ? items[i] : {};
            let rawNo = it.nomor_surat || String(i + 1).padStart(2, '0');
            let nomor_surat = rawNo.includes('/SPD/') ? rawNo : `${rawNo}/SPD/${year}`;

            previewList.push({
                nomor_surat,
                tanggal_surat,
                kategori: kategori || 'Organik',
                penerima: it.penerima || 'Pegawai BPS',
                nip: it.nip || '-',
                pangkat_golongan: it.pangkat_golongan || 'Penata Muda / III.a',
                jabatan: it.jabatan || 'Statistisi Ahli Pertama',
                tingkat_biaya: 'C',
                maksud_tujuan: maksud_tujuan || '-',
                alat_angkutan: 'Kendaraan Umum',
                tempat_berangkat: it.tempat_berangkat || 'Koba',
                tempat_tujuan: it.tempat_tujuan || 'Kecamatan Koba',
                lama_hari: parseInt(it.lama_hari) || 1,
                tanggal_berangkat: it.tanggal_berangkat || tanggal_surat,
                tanggal_kembali: it.tanggal_kembali || tanggal_surat,
                anggaran_kode: anggaran_kode || '2902.BMA.006.530.B.524113',
                pejabat_ppk: pejabat_ppk || 'Hadi Nur Rahmat, SST'
            });
        }
        res.json({ success: true, previewList });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

app.post('/surat/spd/save-batch', requireAuth, async (req, res) => {
    const { items } = req.body;
    const userSatker = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';
    if (!items || !Array.isArray(items) || items.length === 0) {
        return res.json({ success: false, message: 'Tidak ada data untuk disimpan.' });
    }

    try {
        let placeholders = [];
        let flatValues = [];
        let count = 1;

        items.forEach(it => {
            const asal = (it.tempat_berangkat || 'Koba').trim();
            const tujuanDest = (it.tempat_tujuan || it.tujuan || 'Kecamatan Koba').trim();
            const wilayahGabung = `${asal} -> ${tujuanDest}`;
            
            const maksudDinas = (it.maksud_tujuan || it.tujuan || '-').trim();
            const tglKegiatanGabung = it.tanggal_kegiatan_gabung || formatRentangTanggalVerbal(it.tanggal_berangkat || it.tanggal_surat, it.tanggal_kembali || it.tanggal_surat);

            placeholders.push(`($${count}, $${count+1}, $${count+2}, $${count+3}, $${count+4}, $${count+5}, $${count+6}, $${count+7}, $${count+8}, $${count+9}, $${count+10})`);
            flatValues.push(
                'spd',
                it.nomor_surat ? String(it.nomor_surat).trim() : `01/SPD/2026`,
                it.tanggal_surat || null,
                it.kategori || 'Organik',
                it.penerima || 'Pegawai BPS',
                maksudDinas,
                wilayahGabung,
                it.anggaran_kode || '-',
                tglKegiatanGabung,
                it.pejabat_ppk || 'Hadi Nur Rahmat, SST',
                userSatker
            );
            count += 11;
        });

        await db.query(`INSERT INTO surat (jenis_surat, nomor_surat, tanggal_surat, kategori, penerima, tujuan, wilayah_tugas, anggaran_kode, tanggal_kegiatan, penandatangan, satker) VALUES ${placeholders.join(', ')} ON CONFLICT DO NOTHING`, flatValues);
        res.json({ success: true });
    } catch (e) {
        res.json({ success: false, message: e.message });
    }
});

app.post('/surat/spd/import', requireAuth, upload.single('file_excel'), async (req, res) => {
    if (!req.file) return res.redirect('/surat/spd');

    try {
        const workbook = xlsx.read(req.file.buffer, { type: 'buffer', cellDates: false });
        const sheetName = workbook.SheetNames[0];
        const rows = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: '' });

        const validRows = [];
        for (let i = 1; i < rows.length; i++) {
            const r = rows[i];
            if (!r || r.length === 0) continue;

            const noSurat = String(r[0] || '').trim();
            if (noSurat) {
                const tgl = parseExcelDate(r[1]) || extractDateFromNomorSurat(noSurat) || null;
                const tujuanInstansi = String(r[2] || '').trim() || 'Kecamatan Koba';
                const maksudKegiatan = String(r[3] || '').trim() || '-';
                const anggaran = String(r[4] || '').trim() || '-';
                const penerima = String(r[5] || '').trim() || '-';
                const dariTempat = String(r[6] || '').trim() || 'Koba';
                
                const wilayahGabung = `${dariTempat} -> ${tujuanInstansi}`;
                const tglKegiatan = String(r[7] || '').trim() || `${tgl || ''} s.d ${tgl || ''}`;
                const penandatangan = String(r[8] || '').trim() || 'Hadi Nur Rahmat, SST';

                validRows.push(['spd', noSurat, tgl, 'Organik', penerima, maksudKegiatan, wilayahGabung, anggaran, tglKegiatan, penandatangan]);
            }
        }

        if (validRows.length > 0) {
            let placeholders = [];
            let flatValues = [];
            let count = 1;
            validRows.forEach(row => {
                placeholders.push(`($${count}, $${count+1}, $${count+2}, $${count+3}, $${count+4}, $${count+5}, $${count+6}, $${count+7}, $${count+8}, $${count+9})`);
                flatValues.push(...row);
                count += 10;
            });
            await db.query(`INSERT INTO surat (jenis_surat, nomor_surat, tanggal_surat, kategori, penerima, tujuan, wilayah_tugas, anggaran_kode, tanggal_kegiatan, penandatangan) VALUES ${placeholders.join(', ')} ON CONFLICT DO NOTHING`, flatValues);
        }

        res.redirect('/surat/spd?msg=Berhasil+mengimpor+data+SPD');
    } catch (e) {
        console.error('Error import Excel SPD:', e);
        res.redirect('/surat/spd?msg=Gagal+impor+SPD');
    }
});

app.post('/surat/spd/edit/:id', requireAuth, async (req, res) => {
    const { id } = req.params;
    const { 
        nomor_surat, tanggal_surat, kategori, penerima, 
        tempat_berangkat, tempat_tujuan, maksud_tujuan, 
        tanggal_berangkat, tanggal_kembali, anggaran_kode, pejabat_ppk 
    } = req.body;

    try {
        const cleanTglSurat = (tanggal_surat && tanggal_surat.trim() !== '') ? tanggal_surat : null;
        const cleanTglBerangkat = (tanggal_berangkat && tanggal_berangkat.trim() !== '') ? tanggal_berangkat : cleanTglSurat;
        const cleanTglKembali = (tanggal_kembali && tanggal_kembali.trim() !== '') ? tanggal_kembali : cleanTglBerangkat;

        const wilayahGabung = `${(tempat_berangkat || 'Koba').trim()} -> ${(tempat_tujuan || 'Kecamatan Koba').trim()}`;
        const tglKegiatanGabung = formatRentangTanggalVerbal(cleanTglBerangkat, cleanTglKembali);
        const cleanNomor = (nomor_surat || '').trim();

        const existing = await getAsync(`SELECT id FROM surat WHERE jenis_surat = 'spd' AND LOWER(TRIM(nomor_surat)) = LOWER(TRIM($1)) AND id != $2`, [cleanNomor, parseInt(id, 10)]);
        if (existing) {
            return res.redirect(`/surat/spd?msg=Gagal+memperbarui+SPD:+Nomor+SPD+'${encodeURIComponent(cleanNomor)}'+sudah+digunakan+oleh+data+lain.`);
        }

        const sql = `UPDATE surat SET nomor_surat = $1, tanggal_surat = $2, kategori = $3, penerima = $4, tujuan = $5, wilayah_tugas = $6, anggaran_kode = $7, tanggal_kegiatan = $8, penandatangan = $9 WHERE id = $10 AND jenis_surat = 'spd'`;

        await db.query(sql, [
            cleanNomor,
            cleanTglSurat,
            kategori || 'Organik',
            (penerima || 'Pegawai BPS').trim(),
            (maksud_tujuan || '-').trim(),
            wilayahGabung,
            (anggaran_kode || '-').trim(),
            tglKegiatanGabung,
            pejabat_ppk || 'Hadi Nur Rahmat, SST',
            parseInt(id, 10)
        ]);

        res.redirect('/surat/spd?msg=SPD+berhasil+diperbarui');
    } catch (e) {
        console.error("Error edit SPD:", e);
        res.redirect('/surat/spd?msg=Gagal+memperbarui+SPD:+' + encodeURIComponent(e.message));
    }
});

app.post('/surat/spd/delete-multiple', requireAuth, async (req, res) => {
    let ids = req.body.ids;
    if (!ids) return res.redirect('/surat/spd');
    if (!Array.isArray(ids)) ids = [ids];

    const cleanIds = ids.map(id => parseInt(id, 10)).filter(id => !isNaN(id) && id > 0);
    if (cleanIds.length === 0) return res.redirect('/surat/spd');

    try {
        await db.query(`DELETE FROM surat WHERE id = ANY($1::int[]) AND jenis_surat = 'spd'`, [cleanIds]);
        if (req.xhr || req.headers.accept?.includes('json')) {
            res.json({ success: true, count: cleanIds.length });
        } else {
            res.redirect('/surat/spd?msg=Data+SPD+berhasil+dihapus');
        }
    } catch (e) {
        console.error("Error delete-multiple SPD:", e);
        res.status(500).json({ success: false, message: e.message });
    }
});

app.get('/surat/spd/export-excel', requireAuth, async (req, res) => {
    try {
        const rows = await queryAsync(`SELECT nomor_surat as "Nomor SPD", tanggal_surat as "Tanggal SPD", kategori as "Kategori", penerima as "Pelaksana SPD", tujuan as "Maksud Perjalanan Dinas", wilayah_tugas as "Rute Perjalanan", anggaran_kode as "Akun Anggaran", tanggal_kegiatan as "Tanggal Kegiatan", penandatangan as "Pejabat PPK" FROM surat WHERE jenis_surat = 'spd' ORDER BY tanggal_surat DESC, id DESC`);
        
        const worksheet = xlsx.utils.json_to_sheet(rows || []);
        const workbook = xlsx.utils.book_new();
        xlsx.utils.book_append_sheet(workbook, worksheet, 'Data_SPD');
        const buffer = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });
        
        res.setHeader('Content-Disposition', `attachment; filename="Data_SPD_BPS_Bangka_Tengah_${Date.now()}.xlsx"`);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.send(buffer);
    } catch (e) {
        console.error("Export SPD error:", e);
        res.redirect('/surat/spd?msg=Gagal+export+Excel+SPD');
    }
});

app.get('/surat/spd/download-template', requireAuth, (req, res) => {
    const year = new Date().getFullYear();
    const sampleData = [{
        'Nomor SPD': `01/SPD/${year}`,
        'Tanggal SPD': `${year}-01-08`,
        'Kategori': 'Organik',
        'Pelaksana SPD': 'Ghaffar Ismail, S.Tr.Stat.',
        'Maksud Perjalanan Dinas': 'Pengawasan Lapangan Sensus',
        'Rute Perjalanan': 'Koba -> Kecamatan Koba',
        'Akun Anggaran': '2902.BMA.006.530.B.524113',
        'Tgl Kegiatan': `${year}-01-08 s.d ${year}-01-08`,
        'Pejabat PPK': 'Hadi Nur Rahmat, SST'
    }];
    const worksheet = xlsx.utils.json_to_sheet(sampleData);
    const workbook = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(workbook, worksheet, 'Template_SPD');
    const buffer = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Disposition', 'attachment; filename="Template_SPD.xlsx"');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(buffer);
});

app.get('/api/klasifikasi', requireAuth, async (req, res) => {
    const q = (req.query.q || '').trim();
    try {
        if (!q) {
            const rows = await queryAsync(`SELECT * FROM klasifikasi_arsip ORDER BY id ASC LIMIT 50`);
            res.json(rows);
        } else {
            const keyword = `%${q}%`;
            const rows = await queryAsync(`SELECT * FROM klasifikasi_arsip WHERE kode LIKE $1 OR subklasifikasi LIKE $1 OR kategori LIKE $1 ORDER BY id ASC LIMIT 50`, [keyword]);
            res.json(rows);
        }
    } catch (e) {
        res.json([]);
    }
});

app.get('/surat/nota_dinas', requireAuth, async (req, res) => {
    try {
        const [suratRows, klasifikasiRows] = await Promise.all([
            queryAsync(`SELECT * FROM surat WHERE jenis_surat = 'nota_dinas' ORDER BY tanggal_surat DESC, id DESC`),
            queryAsync(`SELECT * FROM klasifikasi_arsip ORDER BY id ASC`)
        ]);

        res.render('nota_dinas', {
            jenisKey: 'nota_dinas',
            namaSurat: 'Nota Dinas',
            suratList: suratRows || [],
            klasifikasiList: klasifikasiRows || [],
            currentPage: 'nota_dinas'
        });
    } catch (e) {
        res.render('nota_dinas', { jenisKey: 'nota_dinas', namaSurat: 'Nota Dinas', suratList: [], klasifikasiList: [], currentPage: 'nota_dinas' });
    }
});

// -------------------------------------------------------------
// ARSIP SURAT MASUK
// -------------------------------------------------------------
// Arsip Surat Masuk Berdasarkan Satker Login
app.get('/arsip/masuk', requireAuth, async (req, res) => {
    const userSatker = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';
    try {
        const rows = await queryAsync(`SELECT * FROM surat_masuk WHERE satker = $1 ORDER BY id DESC`, [userSatker]);
        res.render('arsip_masuk', {
            suratMasuk: rows || [],
            currentPage: 'arsip_masuk',
            alert: req.query.msg || null
        });
    } catch (e) {
        res.render('arsip_masuk', { suratMasuk: [], currentPage: 'arsip_masuk', alert: null });
    }
});

app.post('/arsip/masuk/add', requireAuth, upload.array('lampiran_files', 10), async (req, res) => {
    const { no_urut, nomor_surat, pengirim, perihal, tanggal_masuk, tanggal_surat } = req.body;
    const userSatker = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';
    
    try {
        let filesData = [];
        if (req.files && req.files.length > 0) {
            filesData = req.files.map(f => ({
                name: f.originalname,
                ext: path.extname(f.originalname).replace('.', '').toLowerCase(),
                data: f.buffer.toString('base64')
            }));
        }

        await db.query(
            `INSERT INTO surat_masuk (no_urut, nomor_surat, pengirim, perihal, tanggal_masuk, tanggal_surat, files_json, file_count, satker) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
                (no_urut || '').trim(), 
                (nomor_surat || '').trim(), 
                (pengirim || '').trim(), 
                perihal ? perihal.trim() : '-', 
                tanggal_masuk, 
                tanggal_surat || null,
                JSON.stringify(filesData), 
                filesData.length,
                userSatker
            ]
        );

        res.redirect('/arsip/masuk?msg=Surat+masuk+berhasil+ditambahkan');
    } catch (e) {
        console.error("Error add surat_masuk:", e);
        res.redirect('/arsip/masuk?msg=Gagal+menambahkan+surat+masuk:+' + encodeURIComponent(e.message));
    }
});

app.post('/arsip/masuk/edit/:id', requireAuth, upload.array('lampiran_files', 10), async (req, res) => {
    const { no_urut, nomor_surat, pengirim, perihal, tanggal_masuk, tanggal_surat } = req.body;
    const id = req.params.id;

    try {
        if (req.files && req.files.length > 0) {
            const filesData = req.files.map(f => ({
                name: f.originalname,
                ext: path.extname(f.originalname).replace('.', '').toLowerCase(),
                data: f.buffer.toString('base64')
            }));

            await db.query(
                `UPDATE surat_masuk SET no_urut = $1, nomor_surat = $2, pengirim = $3, perihal = $4, tanggal_masuk = $5, tanggal_surat = $6, files_json = $7, file_count = $8 WHERE id = $9`,
                [
                    (no_urut || '').trim(),
                    nomor_surat.trim(),
                    pengirim.trim(),
                    perihal ? perihal.trim() : '-',
                    tanggal_masuk,
                    tanggal_surat || null,
                    JSON.stringify(filesData),
                    filesData.length,
                    parseInt(id, 10)
                ]
            );
        } else {
            await db.query(
                `UPDATE surat_masuk SET no_urut = $1, nomor_surat = $2, pengirim = $3, perihal = $4, tanggal_masuk = $5, tanggal_surat = $6 WHERE id = $7`,
                [
                    (no_urut || '').trim(),
                    nomor_surat.trim(),
                    pengirim.trim(),
                    perihal ? perihal.trim() : '-',
                    tanggal_masuk,
                    tanggal_surat || null,
                    parseInt(id, 10)
                ]
            );
        }

        res.redirect('/arsip/masuk?msg=Surat+masuk+berhasil+diperbarui');
    } catch (e) {
        console.error("Error edit surat_masuk:", e);
        res.redirect('/arsip/masuk?msg=Gagal+memperbarui+surat+masuk:+' + encodeURIComponent(e.message));
    }
});

app.post('/arsip/masuk/delete/:id', requireAuth, (req, res) => {
    db.query(`DELETE FROM surat_masuk WHERE id = $1`, [req.params.id], () => res.redirect('/arsip/masuk?msg=Surat+masuk+berhasil+dihapus'));
});

app.get('/arsip/masuk/download/:id', requireAuth, async (req, res) => {
    try {
        const row = await getAsync(`SELECT * FROM surat_masuk WHERE id = ?`, [req.params.id]);
        if (!row) return res.status(404).send('Arsip surat masuk tidak ditemukan.');

        let files = [];
        try { files = JSON.parse(row.files_json); } catch(e) { files = []; }

        if (files.length > 0 && files[0].data) {
            const fileBuffer = Buffer.from(files[0].data, 'base64');
            res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(files[0].name)}"`);
            res.setHeader('Content-Type', 'application/octet-stream');
            return res.send(fileBuffer);
        }

        res.status(404).send('Berkas lampiran tidak tersedia.');
    } catch (err) {
        console.error("Error download surat masuk:", err);
        res.redirect('/arsip/masuk?msg=Gagal+mengunduh+lampiran');
    }
});

// -------------------------------------------------------------
// ROUTE MENU KUITANSI & RINCIAN BIAYA PERJALANAN DINAS
// -------------------------------------------------------------
// -------------------------------------------------------------
// ROUTE MENU KUITANSI & RINCIAN BIAYA (MIRIP GENERATE)
// -------------------------------------------------------------
app.get('/kwitansi', requireAuth, async (req, res) => {
    let selectedJenis = req.query.jenis || 'rincian_biaya'; // 'rincian_biaya' (SPD) atau 'kuitansi_riil' (Surat Tugas)
    const userSatker = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';

    const jenisList = [
        { key: 'rincian_biaya', name: 'Rincian Biaya & Rampung SPD (Ref. SPD)' },
        { key: 'kuitansi_riil', name: 'Daftar Pengeluaran Riil / Translok (Ref. Surat Tugas)' }
    ];

    try {
        const [spdRows, suratTugasRows, pegawaiRows] = await Promise.all([
            queryAsync(`SELECT * FROM surat WHERE jenis_surat = 'spd' AND satker = $1 ORDER BY tanggal_surat DESC, id DESC`, [userSatker]),
            queryAsync(`SELECT * FROM surat WHERE jenis_surat = 'surat_tugas' AND satker = $1 ORDER BY tanggal_surat DESC, id DESC`, [userSatker]),
            queryAsync(`SELECT * FROM pegawai WHERE satker = $1 ORDER BY nama ASC`, [userSatker])
        ]);

        res.render('kwitansi', {
            selectedJenis,
            jenisList,
            spdList: spdRows || [],
            suratTugasList: suratTugasRows || [],
            pegawaiList: pegawaiRows || [],
            currentPage: 'kwitansi',
            currentUser: req.session.user
        });
    } catch (e) {
        console.error("Error kwitansi route:", e);
        res.render('kwitansi', {
            selectedJenis,
            jenisList,
            spdList: [],
            suratTugasList: [],
            pegawaiList: [],
            currentPage: 'kwitansi',
            currentUser: req.session.user
        });
    }
});

// -------------------------------------------------------------
// ARSIP SURAT KELUAR
// -------------------------------------------------------------
// Arsip Surat Keluar Berdasarkan Satker Login
app.get('/arsip/keluar', requireAuth, async (req, res) => {
    const userSatker = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';
    const jenisMap = {
        'surat_tugas': 'Surat Tugas', 'spd': 'SPD', 'sk': 'SK Kegiatan', 'sk_kpa': 'SK KPA',
        'sk_kgb': 'SK KGB', 'sk_cuti': 'SK Cuti Besar', 'surat_pbj_ppk': 'Surat PBJ & PPK',
        'form_permintaan': 'Form Permintaan', 'bast': 'BAST', 'bast2': 'BAST MBG / Peta',
        'nota_dinas': 'Nota Dinas', 'spb': 'Nota Dinas', 'brs': 'BRS', 'sop': 'SOP',
        'spk': 'SPK', 'surat_lainnya': 'Lainnya'
    };

    try {
        const rows = await queryAsync(`SELECT id, jenis_surat, nomor_surat, tanggal_surat, tujuan, penerima, wilayah_tugas, anggaran_kode, tanggal_kegiatan, files_json, created_at FROM surat WHERE satker = $1 ORDER BY tanggal_surat DESC, id DESC`, [userSatker]);

        const combinedList = (rows || []).map(item => {
            let jKey = item.jenis_surat;
            if (jKey === 'spb') jKey = 'nota_dinas';
            return { ...item, jenis_surat: jKey, tujuan: item.tujuan || '-' };
        });

        res.render('arsip_keluar', {
            suratKeluar: combinedList,
            jenisMap,
            currentPage: 'arsip_keluar',
            alert: req.query.msg || null
        });
    } catch (e) {
        res.render('arsip_keluar', { suratKeluar: [], jenisMap, currentPage: 'arsip_keluar', alert: null });
    }
});

app.post('/arsip/keluar/add', requireAuth, (req, res) => {
    const { jenis_surat, nomor_surat, tujuan, penerima, wilayah_tugas, anggaran_kode, tanggal_surat } = req.body;
    const cleanNomor = (nomor_surat || '').trim();

    if (!cleanNomor) return res.redirect('/arsip/keluar?msg=Nomor+surat+wajib+diisi');

    db.query(
        `INSERT INTO surat (jenis_surat, nomor_surat, tanggal_surat, kategori, tujuan, anggaran_kode, penerima, wilayah_tugas, tanggal_kegiatan, penandatangan, files_json) VALUES ($1, $2, $3, 'Organik', $4, $5, $6, $7, $8, 'Kepala BPS Kabupaten Bangka Tengah', '[]')`,
        [jenis_surat || 'surat_lainnya', cleanNomor, tanggal_surat, (tujuan || '-').trim(), (anggaran_kode || '-').trim(), (penerima || 'BPS Kab. Bangka Tengah').trim(), (wilayah_tugas || 'Kab. Bangka Tengah').trim(), tanggal_surat],
        () => res.redirect('/arsip/keluar?msg=Arsip+surat+keluar+berhasil+ditambahkan')
    );
});

app.post('/arsip/keluar/upload-lampiran', requireAuth, upload.array('lampiran_files', 10), async (req, res) => {
    const { id, jenis_surat } = req.body;
    
    try {
        let filesData = [];
        if (req.files && req.files.length > 0) {
            filesData = req.files.map(f => ({
                name: f.originalname,
                ext: path.extname(f.originalname).replace('.', '').toLowerCase(),
                data: f.buffer.toString('base64')
            }));
        }

        await db.query(
            `UPDATE surat SET files_json = $1 WHERE id = $2`,
            [JSON.stringify(filesData), parseInt(id, 10)]
        );

        res.redirect('/arsip/keluar?msg=Lampiran+surat+keluar+berhasil+diunggah');
    } catch (e) {
        console.error("Error upload lampiran surat keluar:", e);
        res.redirect('/arsip/keluar?msg=Gagal+mengunggah+lampiran:+' + encodeURIComponent(e.message));
    }
});

app.get('/arsip/keluar/download/:jenis/:id', requireAuth, async (req, res) => {
    try {
        const row = await getAsync(`SELECT * FROM surat WHERE id = ?`, [req.params.id]);
        if (!row) return res.status(404).send('Arsip surat keluar tidak ditemukan.');

        let files = [];
        try { files = JSON.parse(row.files_json); } catch(e) { files = []; }

        if (files.length > 0 && files[0].data) {
            const fileBuffer = Buffer.from(files[0].data, 'base64');
            res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(files[0].name)}"`);
            res.setHeader('Content-Type', 'application/octet-stream');
            return res.send(fileBuffer);
        }

        res.status(404).send('Berkas lampiran tidak tersedia.');
    } catch (err) {
        console.error("Error download surat keluar:", err);
        res.redirect('/arsip/keluar?msg=Gagal+mengunduh+lampiran');
    }
});

// -------------------------------------------------------------
// PEGAWAI & TEMPLATE
// -------------------------------------------------------------
// 1. Tampilkan Pegawai Sesuai Satker User yang Login
app.get('/pegawai', requireAuth, async (req, res) => {
    const userSatker = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';
    try {
        const rows = await queryAsync(`SELECT * FROM pegawai WHERE satker = $1 ORDER BY id ASC`, [userSatker]);
        const mappedRows = (rows || []).map(r => ({
            ...r,
            satker: r.satker || userSatker
        }));
        res.render('pegawai', { 
            pegawai: mappedRows, 
            currentPage: 'pegawai', 
            alert: req.query.msg || null 
        });
    } catch (e) {
        console.error("Error pegawai route:", e);
        res.render('pegawai', { pegawai: [], currentPage: 'pegawai', alert: null });
    }
});

app.get('/pegawai/download-template', requireAuth, (req, res) => {
    const sampleData = [
        { 'Nama': 'Ghaffar Ismail, S.Tr.Stat.', 'Jabatan': 'Pranata Komputer Ahli Pertama BPS Kabupaten Bangka Tengah', 'NIP': '200005222026031001', 'Golongan': 'III/a', 'Pangkat': 'Penata Muda', 'Status': 'Organik', 'Asal': 'Koba', 'Satker': 'BPS Kabupaten Bangka Tengah' },
        { 'Nama': 'Aliyus', 'Jabatan': 'Mitra Statistik BPS Kabupaten Bangka Tengah', 'NIP': '-', 'Golongan': '-', 'Pangkat': '-', 'Status': 'Mitra', 'Asal': 'Koba', 'Satker': 'BPS Kabupaten Bangka Tengah' }
    ];

    const worksheet = xlsx.utils.json_to_sheet(sampleData);
    const workbook = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(workbook, worksheet, 'Template_Pegawai');
    const buffer = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Disposition', 'attachment; filename="Template_Import_Pegawai.xlsx"');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(buffer);
});

const XLSX = require('xlsx'); // Pastikan modul xlsx sudah terinstall

// ==========================================
// RUTE EXPORT EXCEL PEGAWAI (Aman untuk Data Banyak)
// ==========================================
app.get('/pegawai/export-excel', requireAuth, async (req, res) => {
    const userSatker = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';
    try {
        // PERBAIKAN: Tambahkan no_rek dan no_hp ke dalam kueri SELECT
        const rows = await queryAsync(`SELECT id, nama, jabatan, nip, no_rek, no_hp, golongan, pangkat, status, asal, satker FROM pegawai WHERE satker = $1 ORDER BY id ASC`, [userSatker]);
        
        const worksheet = XLSX.utils.json_to_sheet(rows);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "Data Pegawai");

        const excelBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' });

        res.setHeader('Content-Disposition', `attachment; filename="Data_Pegawai_${userSatker.replace(/\s+/g, '_')}.xlsx"`);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.send(excelBuffer);
    } catch (e) {
        console.error("Error export pegawai:", e);
        res.status(500).send("Gagal mengeksport data pegawai: " + e.message);
    }
});

// 4. Import Excel Sesuai Satker User Aktif
app.post('/pegawai/import-excel', requireAuth, upload.single('excel_file'), async (req, res) => {
    if (!req.file) return res.redirect('/pegawai?msg=Pilih+file+terlebih+dahulu');
    const userSatker = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';

    try {
        const workbook = xlsx.read(req.file.buffer, { type: 'buffer' });
        const sheetName = workbook.SheetNames[0];
        const rawData = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName]);

        const validRows = [];
        for (const row of rawData) {
            const nama = row['Nama'] || row['NAMA'] || row['nama'];
            if (nama && String(nama).trim() !== '' && String(nama) !== '(2)') {
                let nip = String(row['NIP'] || row['nip'] || '-').trim();
                if (nip.endsWith('.0')) nip = nip.slice(0, -2);
                const statusVal = String(row['Status'] || row['Status '] || (nip !== '-' ? 'Organik' : 'Mitra')).trim();
                const asalVal = String(row['Asal'] || row['asal'] || 'Koba').trim();
                const satkerVal = String(row['Satker'] || row['satker'] || userSatker).trim();
                validRows.push([String(nama).trim(), String(row['Jabatan'] || '-').trim(), nip, String(row['Golongan'] || '-').trim(), String(row['Pangkat'] || '-').trim(), statusVal, asalVal || 'Koba', satkerVal]);
            }
        }

        if (validRows.length > 0) {
            let placeholders = [];
            let flatValues = [];
            let count = 1;
            validRows.forEach(row => {
                placeholders.push(`($${count}, $${count+1}, $${count+2}, $${count+3}, $${count+4}, $${count+5}, $${count+6}, $${count+7}, 'bps1904', 'pegawai')`);
                flatValues.push(...row);
                count += 8;
            });
            await db.query(`INSERT INTO pegawai (nama, jabatan, nip, golongan, pangkat, status, asal, satker, password, role) VALUES ${placeholders.join(', ')}`, flatValues);
        }

        res.redirect(`/pegawai?msg=Berhasil+mengimpor+${validRows.length}+data+pegawai`);
    } catch (err) {
        console.error("Error import pegawai:", err);
        res.redirect(`/pegawai?msg=Gagal+impor:+${encodeURIComponent(err.message)}`);
    }
});

// 2. Tambah 1 Orang Pegawai Sesuai Satker User Aktif
app.post('/pegawai/add', requireAuth, async (req, res) => {
    const { nama, jabatan, nip, no_rek, no_hp, golongan, pangkat, status, asal, satker } = req.body;
    const userSatker = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';
    try {
        await db.query(
            `INSERT INTO pegawai (nama, jabatan, nip, no_rek, no_hp, golongan, pangkat, status, asal, satker, password, role) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'bps1904', 'pegawai')`,
            [
                (nama || '').trim(),
                (jabatan || '-').trim(),
                (nip || '-').trim(),
                (no_rek || '-').trim(),
                (no_hp || '-').trim(),
                (golongan || '-').trim(),
                (pangkat || '-').trim(),
                (status || 'Organik').trim(),
                (asal || 'Koba').trim(),
                (satker || userSatker).trim()
            ]
        );
        res.redirect('/pegawai?msg=Data+berhasil+ditambahkan');
    } catch (err) {
        console.error('Error add pegawai:', err);
        res.redirect('/pegawai?msg=Gagal+menambahkan+data');
    }
});

app.post('/pegawai/edit/:id', requireAuth, async (req, res) => {
    const { id } = req.params;
    const { nama, jabatan, nip, no_rek, no_hp, golongan, pangkat, status, asal, satker } = req.body;

    try {
        await db.query(
            `UPDATE pegawai SET nama = $1, jabatan = $2, nip = $3, no_rek = $4, no_hp = $5, golongan = $6, pangkat = $7, status = $8, asal = $9, satker = $10 WHERE id = $11`,
            [
                (nama || '').trim(),
                (jabatan || '-').trim(),
                (nip || '-').trim(),
                (no_rek || '-').trim(),
                (no_hp || '-').trim(),
                (golongan || '-').trim(),
                (pangkat || '-').trim(),
                (status || 'Organik').trim(),
                (asal || 'Koba').trim(),
                (satker || 'BPS Kabupaten Bangka Tengah').trim(),
                parseInt(id, 10)
            ]
        );
        res.redirect('/pegawai?msg=Data+pegawai+berhasil+diperbarui');
    } catch (err) {
        console.error('Error update pegawai:', err);
        res.redirect('/pegawai?msg=Gagal+memperbarui+data+pegawai');
    }
});

app.post('/pegawai/delete/:id', requireAuth, async (req, res) => {
    try {
        await db.query(`DELETE FROM pegawai WHERE id = $1`, [req.params.id]);
        res.redirect('/pegawai?msg=Data+berhasil+dihapus');
    } catch (e) {
        res.redirect('/pegawai?msg=Gagal+menghapus+data');
    }
});

app.post('/pegawai/delete-multiple', requireAuth, async (req, res) => {
    let { ids } = req.body;
    if (!ids || !Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ success: false, message: 'Tidak ada data dipilih.' });
    }

    const cleanIds = ids.map(id => parseInt(id, 10)).filter(id => !isNaN(id) && id > 0);
    if (cleanIds.length === 0) {
        return res.status(400).json({ success: false, message: 'ID tidak valid.' });
    }

    try {
        const result = await db.query(`DELETE FROM pegawai WHERE id = ANY($1::int[])`, [cleanIds]);
        res.json({ success: true, count: result.rowCount || cleanIds.length, message: `${result.rowCount || cleanIds.length} data berhasil dihapus` });
    } catch (err) {
        console.error('Error delete-multiple pegawai:', err);
        res.status(500).json({ success: false, message: err.message });
    }
});

// 3. Tambah Banyak (Batch) Sesuai Satker User Aktif
app.post('/pegawai/add-batch', requireAuth, async (req, res) => {
    const { items } = req.body;
    const userSatker = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';
    if (!items || !Array.isArray(items) || items.length === 0) {
        return res.json({ success: false, message: 'Tidak ada data.' });
    }
    try {
        let placeholders = [];
        let flatValues = [];
        let count = 1;
        items.forEach(it => {
            placeholders.push(`($${count}, $${count+1}, $${count+2}, $${count+3}, $${count+4}, $${count+5}, $${count+6}, $${count+7}, $${count+8}, $${count+9}, 'bps1904', 'pegawai')`);
            flatValues.push(
                it.nama || '',
                it.jabatan || '-',
                it.nip || '-',
                it.no_rek || '-',
                it.no_hp || '-',
                it.golongan || '-',
                it.pangkat || '-',
                it.status || 'Mitra',
                it.asal || 'Koba',
                it.satker || userSatker
            );
            count += 10;
        });
        await db.query(`INSERT INTO pegawai (nama, jabatan, nip, no_rek, no_hp, golongan, pangkat, status, asal, satker, password, role) VALUES ${placeholders.join(', ')}`, flatValues);
        res.json({ success: true, message: `${items.length} data pegawai berhasil ditambahkan` });
    } catch (e) {
        res.json({ success: false, message: e.message });
    }
});

// Route Menampilkan Template Sesuai Satker User yang Login
app.get('/template', requireAuth, async (req, res) => {
    const userSatker = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';
    try {
        const rows = await queryAsync(`SELECT * FROM templates WHERE satker = $1 ORDER BY id DESC`, [userSatker]);
        res.render('template', { templates: rows || [], currentPage: 'template', alert: req.query.msg || null });
    } catch (e) {
        res.render('template', { templates: [], currentPage: 'template', alert: null });
    }
});

// Route Menambah Template Disertai Satker User Aktif
app.post('/template/add', requireAuth, upload.array('template_files', 10), async (req, res) => {
    try {
        const { judul } = req.body;
        const cleanJudul = (judul || 'Template Dokumen').trim();
        const userSatker = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';
        const d = new Date();
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
        const tanggal_upload = `${String(d.getDate()).padStart(2, '0')} ${months[d.getMonth()]} ${d.getFullYear()}`;

        let filesData = [];
        if (req.files && req.files.length > 0) {
            filesData = req.files.map(f => ({
                name: f.originalname,
                ext: path.extname(f.originalname).replace('.', '').toLowerCase(),
                data: f.buffer.toString('base64')
            }));
        } else {
            filesData = [{ name: `${cleanJudul}.docx`, ext: 'docx', data: '' }];
        }

        await db.query(
            `INSERT INTO templates (judul, tanggal_upload, files_json, file_count, watermark, satker) VALUES ($1, $2, $3, $4, $5, $6)`,
            [cleanJudul, tanggal_upload, JSON.stringify(filesData), filesData.length, cleanJudul.toUpperCase(), userSatker]
        );

        res.redirect('/template?msg=Template+berhasil+ditambahkan');
    } catch (err) {
        console.error('Error upload template:', err);
        res.redirect('/template?msg=Gagal+menambahkan+template:+' + encodeURIComponent(err.message));
    }
});

app.get('/template/download/:id', requireAuth, async (req, res) => {
    try {
        const row = await getAsync(`SELECT * FROM templates WHERE id = ?`, [req.params.id]);
        if (!row) return res.status(404).send('Template tidak ditemukan');

        let files = [];
        try { files = JSON.parse(row.files_json); } catch(e) {}

        if (files.length > 0 && files[0].data) {
            const fileBuffer = Buffer.from(files[0].data, 'base64');
            res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(files[0].name)}"`);
            res.setHeader('Content-Type', 'application/octet-stream');
            return res.send(fileBuffer);
        }

        res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(row.judul)}.docx"`);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
        res.send(Buffer.from('Blanko Template BPS'));
    } catch (err) {
        res.redirect('/template?msg=Gagal+mengunduh+template');
    }
});

app.post('/template/delete/:id', requireAuth, async (req, res) => {
    try {
        await db.query(`DELETE FROM templates WHERE id = $1`, [req.params.id]);
        res.redirect('/template?msg=Template+berhasil+dihapus');
    } catch (e) {
        res.redirect('/template?msg=Gagal+menghapus+template');
    }
});

app.get('/sptmkd', requireAuth, async (req, res) => {
    const userSatker = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';
    try {
        const pegawaiRows = await queryAsync(`SELECT * FROM pegawai WHERE satker = $1 ORDER BY nama ASC`, [userSatker]);
        res.render('sptmkd', { pegawaiList: pegawaiRows || [], currentPage: 'sptmkd' });
    } catch (e) {
        console.error("Error sptmkd route:", e);
        res.render('sptmkd', { pegawaiList: [], currentPage: 'sptmkd' });
    }
});

app.get('/generate', requireAuth, async (req, res) => {
    let selectedJenis = req.query.jenis || 'surat_tugas';
    const allowedJenis = ['surat_tugas', 'spd', 'bast'];
    if (!allowedJenis.includes(selectedJenis)) selectedJenis = 'surat_tugas';

    const userSatker = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';

    const generateJenisList = [
        { key: 'surat_tugas', name: 'Surat Tugas' },
        { key: 'spd', name: 'SPD' },
        { key: 'bast', name: 'BAST' }
    ];

    try {
        const [pegawaiRows, suratData] = await Promise.all([
            queryAsync(`SELECT * FROM pegawai WHERE satker = $1 ORDER BY nama ASC`, [userSatker]),
            queryAsync(`SELECT s.*, p.nip, p.pangkat, p.golongan, p.jabatan as jabatan_pegawai FROM surat s LEFT JOIN pegawai p ON s.penerima = p.nama WHERE s.jenis_surat = $1 AND s.satker = $2 ORDER BY s.tanggal_surat DESC, s.id DESC`, [selectedJenis, userSatker])
        ]);

        const suratList = (suratData || []).map(r => {
            if (selectedJenis === 'spd') {
                const parts = (r.wilayah_tugas || 'Koba -> Kecamatan Koba').split('->');
                return { 
                    ...r, 
                    maksud_tujuan: r.tujuan, 
                    tempat_berangkat: (parts[0] || 'Koba').trim(), 
                    tempat_tujuan: (parts[1] || 'Kecamatan Koba').trim() 
                };
            }
            return r;
        });

        res.render('generate', {
            suratList,
            selectedJenis,
            jenisList: generateJenisList,
            pegawaiList: pegawaiRows || [],
            currentPage: 'generate'
        });
    } catch (e) {
        console.error("Error generate route:", e);
        res.render('generate', { suratList: [], selectedJenis, jenisList: generateJenisList, pegawaiList: [], currentPage: 'generate' });
    }
});

app.get('/surat/:jenis/download-template', requireAuth, (req, res) => {
    const { jenis } = req.params;
    const year = new Date().getFullYear();
    const sampleData = [{ 'Nomor Surat': `B-01/19040/KP.650/${year}`, 'Tanggal Surat': `${year}-08-24`, 'Penerima / Petugas': 'Ghaffar Ismail, S.Tr.Stat.', 'Tujuan / Kegiatan': 'Tugas Pengawasan Lapangan' }];
    const worksheet = xlsx.utils.json_to_sheet(sampleData);
    const workbook = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(workbook, worksheet, 'Template');
    const buffer = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Disposition', `attachment; filename="Template_${jenis.toUpperCase()}.xlsx"`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(buffer);
});

// -------------------------------------------------------------
// MENU DISPOSISI SURAT
// -------------------------------------------------------------
const DAFTAR_SATKER_BABEL = [
    { kode: '1900', nama: 'BPS Provinsi Kepulauan Bangka Belitung', email: 'bps1900@bps.go.id' },
    { kode: '1901', nama: 'BPS Kabupaten Belitung', email: 'bps1901@bps.go.id' },
    { kode: '1902', nama: 'BPS Kabupaten Bangka', email: 'bps1902@bps.go.id' },
    { kode: '1903', nama: 'BPS Kabupaten Bangka Barat', email: 'bps1903@bps.go.id' },
    { kode: '1904', nama: 'BPS Kabupaten Bangka Tengah', email: 'bps1904@bps.go.id' },
    { kode: '1905', nama: 'BPS Kabupaten Bangka Selatan', email: 'bps1905@bps.go.id' },
    { kode: '1906', nama: 'BPS Kabupaten Belitung Timur', email: 'bps1906@bps.go.id' },
    { kode: '1971', nama: 'BPS Kota Pangkal Pinang', email: 'bps1971@bps.go.id' }
];

app.get('/disposisi', requireAuth, async (req, res) => {
    const userSatker = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';
    try {
        const suratKeluarRows = await queryAsync(`SELECT id, nomor_surat, tujuan as perihal, tanggal_surat, jenis_surat FROM surat WHERE satker = $1 ORDER BY tanggal_surat DESC, id DESC LIMIT 50`, [userSatker]);

        res.render('disposisi', {
            suratKeluarTerbaru: suratKeluarRows || [],
            satkerList: DAFTAR_SATKER_BABEL, // Menampilkan seluruh daftar satker se-Babel secara lengkap
            currentPage: 'disposisi',
            alert: req.query.msg || null
        });
    } catch (e) {
        console.error("Error disposisi get:", e);
        res.render('disposisi', { suratKeluarTerbaru: [], satkerList: DAFTAR_SATKER_BABEL, currentPage: 'disposisi', alert: null });
    }
});

app.post('/disposisi/kirim', requireAuth, upload.array('lampiran_disposisi', 5), async (req, res) => {
    const { nomor_surat, perihal_disposisi, instruksi, tanggal_surat_rujukan } = req.body;
    let targetEmails = req.body.tujuan_email || [];
    if (!Array.isArray(targetEmails)) targetEmails = [targetEmails];

    if (req.body.tujuan_surat_satker === 'semua' || targetEmails.length === 0) {
        targetEmails = DAFTAR_SATKER_BABEL.map(s => s.email);
    }

    try {
        const emailToSatkerNama = {
            'bps1900@bps.go.id': 'BPS Provinsi Kepulauan Bangka Belitung',
            'bps1901@bps.go.id': 'BPS Kabupaten Belitung',
            'bps1902@bps.go.id': 'BPS Kabupaten Bangka',
            'bps1903@bps.go.id': 'BPS Kabupaten Bangka Barat',
            'bps1904@bps.go.id': 'BPS Kabupaten Bangka Tengah',
            'bps1905@bps.go.id': 'BPS Kabupaten Bangka Selatan',
            'bps1906@bps.go.id': 'BPS Kabupaten Belitung Timur',
            'bps1971@bps.go.id': 'BPS Kota Pangkal Pinang'
        };

        let filesData = [];
        if (req.files && req.files.length > 0) {
            filesData = req.files.map(f => ({
                name: f.originalname,
                ext: path.extname(f.originalname).replace('.', '').toLowerCase(),
                data: f.buffer.toString('base64')
            }));
        }

        const pengirimSurat = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';
        const tglHariIni = new Date().toISOString().split('T')[0];
        const cleanTglSurat = (tanggal_surat_rujukan && tanggal_surat_rujukan.trim() !== '') ? tanggal_surat_rujukan : null;

        for (const email of targetEmails) {
            const namaSatkerTujuan = emailToSatkerNama[email] || 'BPS Kabupaten Bangka Tengah';
            const perihalLengkap = `[DISPOSISI dari ${pengirimSurat}] ${perihal_disposisi || '-'}. Catatan: ${instruksi || '-'}`;

            await db.query(
                `INSERT INTO surat_masuk (nomor_surat, pengirim, perihal, tanggal_masuk, files_json, file_count, satker, tanggal_surat) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
                [
                    (nomor_surat || 'DISP-01').trim(),
                    pengirimSurat,
                    perihalLengkap,
                    tglHariIni,
                    JSON.stringify(filesData),
                    filesData.length,
                    namaSatkerTujuan,
                    cleanTglSurat
                ]
            );
        }

        res.redirect(`/disposisi?msg=Lembar+disposisi+berhasil+diproses+dan+dikirim+ke+${targetEmails.length}+satker+tujuan`);
    } catch (e) {
        console.error("Error disposisi kirim:", e);
        res.redirect('/disposisi?msg=Gagal+memproses+dan+mengirim+disposisi');
    }
});

// API untuk tombol Cek Nomor Surat Keluar
app.get('/api/cek-detail-surat', requireAuth, async (req, res) => {
    const nomor = (req.query.nomor || '').trim();
    if (!nomor) return res.json({ found: false });
    const userSatker = req.session.user.satker || 'BPS Kabupaten Bangka Tengah';

    try {
        const row = await getAsync(`SELECT tujuan as perihal, tanggal_surat FROM surat WHERE satker = $1 AND LOWER(TRIM(nomor_surat)) = LOWER($2)`, [userSatker, nomor]);
        if (row) {
            return res.json({ found: true, perihal: row.perihal || '-', tanggal: row.tanggal_surat || '' });
        }
        res.json({ found: false });
    } catch (e) {
        res.json({ found: false });
    }
});

app.get('/api/cek-nomor-surat-masuk', requireAuth, async (req, res) => {
    const nomor = (req.query.nomor || '').trim();
    if (!nomor) return res.json({ exists: false, source: null });
    
    try {
        const rowMasuk = await getAsync(`SELECT nomor_surat FROM surat_masuk WHERE LOWER(TRIM(nomor_surat)) = LOWER($1)`, [nomor]);
        if (rowMasuk) {
            return res.json({ exists: true, source: 'surat_masuk' });
        }

        const rowKeluar = await getAsync(`SELECT nomor_surat FROM surat WHERE LOWER(TRIM(nomor_surat)) = LOWER($1)`, [nomor]);
        if (rowKeluar) {
            return res.json({ exists: true, source: 'surat_keluar' });
        }

        res.json({ exists: false, source: null });
    } catch (e) {
        res.json({ exists: false, source: null });
    }
});

module.exports = app;

if (process.env.NODE_ENV !== 'production') {
    app.listen(PORT, () => {
        console.log(`SISURAT berjalan di: http://localhost:${PORT}`);
    });
}