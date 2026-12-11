# SIMAJAR — Sistem Informasi Manajemen Aset Jaringan

Aplikasi berbasis web yang dibangun menggunakan **Node.js**, **Express**, **EJS**, **Tailwind CSS**, **Vis.js**, dan **SQLite** untuk mendokumentasikan inventaris aset fisik & perangkat jaringan multi-cabang, pemetaan koneksi *port-to-port*, visualisasi topologi interaktif dengan *grouping* cabang otomatis, cetak stiker label QR, pencatatan mutasi & *maintenance*, manajemen hak akses berbasis peran (RBAC), *backup & restore* terintegrasi, serta *audit logs*.

---

## Arsitektur Sistem

[![Architecture diagram](https://gitdiagram.com/diagram-badge.svg)](https://gitdiagram.com/deepstruct-ilyasa/simajar?utm_source=readme&utm_medium=badge)

![Architecture diagram](public/img/documentation/diagram-simajar.png)

[![Architecture diagram of deepstruct-ilyasa/simajar](https://gitdiagram.com/deepstruct-ilyasa/simajar/diagram.png)](https://gitdiagram.com/deepstruct-ilyasa/simajar?utm_source=readme&utm_medium=picture)diagram-simajar

---

## Daftar Isi

1. [Fitur Utama](#fitur-utama)
2. [Persyaratan Sistem (System Requirements)](#persyaratan-sistem-system-requirements)
3. [Persiapan Environment (Prasyarat)](#persiapan-environment-prasyarat)
   - [A. Linux (Debian 12/13 & Ubuntu 22.04/24.04 LTS)](#a-linux-debian-1213--ubuntu-22042404-lts)
4. [Cara Instalasi & Menjalankan Aplikasi](#cara-instalasi--menjalankan-aplikasi)
5. [Akun Login Default & Keamanan Awal](#akun-login-default--keamanan-awal)
6. [Menjalankan di Background (Production)](#menjalankan-di-background-production)
   - [1. Menggunakan Systemd (Linux)](#1-menggunakan-systemd-linux)
   - [2. Menggunakan Nginx Reverse Proxy (Opsional)](#2-menggunakan-nginx-reverse-proxy-opsional)
7. [Backup & Restore Data](#backup--restore-data)
8. [Struktur Direktori Proyek](#struktur-direktori-proyek)
9. [Troubleshooting Umum](#troubleshooting-umum)

---

## Fitur Utama

### 1. Inventaris Aset Fisik & Siklus Hidup Perangkat
- **Registrasi & Dokumentasi Foto Aset**: Pencatatan kode aset otomatis, Serial Number (SN), MAC Address, tanggal pembelian, vendor, masa garansi, nilai perolehan, serta unggah **Foto Fisik Perangkat** dan **Foto Stiker SN** lengkap dengan fitur *lightbox zoom* & unduh foto.
- **Riwayat Mutasi & Penempatan**: Pelacakan perpindahan aset antar-cabang (`MUTASI_CABANG`), pindah ruangan/rak (`PINDAH_RUANG`), penarikan ke gudang (`DISMANTLE`), hingga penghapusan aset (`DISPOSAL`) beserta PIC pelaksana.
- **Riwayat Service & Maintenance (RMA)**: Pencatatan keluhan kerusakan, tindakan perbaikan, pelaksana/vendor, biaya perbaikan, serta pembaruan status aset otomatis (`active`, `spare`, `maintenance`, `broken`).
- **Integrasi Aset ke Topologi**: Menautkan aset fisik di gudang/cabang langsung ke perangkat aktif pada topologi jaringan.

### 2. Generator & Cetak Stiker Label QR Aset
- **Preview & Cetak Stiker Label QR**: Pembuatan stiker label inventaris otomatis berisi QR Code, nama instansi, kode aset, nama perangkat, dan Serial Number.
- **Dukungan Multi-Ukuran Kertas Thermal**: Mendukung preset ukuran kertas label **`58 x 32 mm`**, **`50 x 30 mm`**, **`60 x 40 mm`**, dan **`80 x 50 mm`** dengan tampilan *live preview* presisi sebelum dicetak.

### 3. Visualisasi Topologi Jaringan Interaktif & Multi-Branch Grouping
- **Dynamic Branch Grouping Zones**: Pada mode filter **Semua Cabang**, perangkat dari masing-masing cabang otomatis dikelompokkan ke dalam zona lingkaran berbatas garis putus-putus dengan *badge* nama cabang dan warna adaptif (*Golden Angle HSL*) yang otomatis menyesuaikan ukuran saat node digeser.
- **Kartu Node Kustom, Ikon Model Perangkat & Indikator Kapasitas Link**: Node menampilkan ikon kustom model perangkat atau ikon kategori perangkat (*Router*, *Firewall*, *Switch*, *Access Point*, *Modem/ONT*, *Server*, *CCTV*, *DVR/NVR*, *VoIP*), *hostname*, dan IP Address. Garis koneksi dibedakan berdasarkan kecepatan link (`100M`, `1G`, `2.5G/10G`, `40G/100G`) serta garis putus-putus untuk *end-device*.
- **Smart Port Orientation & Inspector Panel**: Label arah port (`Port A ↔ Port B`) otomatis menyesuaikan posisi visual kiri-kanan saat node dirotasi/digeser, dilengkapi *Inspector Panel* interaktif untuk melihat detail perangkat maupun spesifikasi kabel/VLAN.
- **Export PNG Resolusi Tinggi (HD)**: Mengekspor keseluruhan topologi besar ke gambar PNG beresolusi tinggi (skala hingga 2X HD) lengkap dengan *header* informasi cabang, waktu ekspor, lingkaran *grouping*, dan legenda kapasitas link tanpa buram saat di-*zoom*.

### 4. Custom Faceplate, Ikon Model Perangkat & Port-to-Port Connection Tracking
- **Penambahan Custom Faceplate**: Membuat dan menyesuaikan tata letak panel depan/belakang perangkat secara kustom (jumlah baris/rak, tata letak port RJ45, SFP/SFP+, *console/management*, serta dukungan PoE) sehingga tampilan visual *faceplate* sesuai dengan bentuk fisik perangkat di lapangan.
- **Pemberian Ikon pada Model Perangkat**: Mengatur ikon khusus pada setiap model perangkat agar mudah dibedakan pada daftar inventaris maupun kanvas topologi jaringan.
- **Interactive Visual Faceplate**: Tampilan fisik susunan port perangkat yang dapat diklik untuk menghubungkan atau memutus kabel secara visual.
- **Dokumentasi Detail Koneksi**: Pencatatan jenis media kabel (UTP Cat6, Fiber Optik, DAC, dll.), *link speed*, informasi VLAN, catatan jalur, hingga koneksi ke *end-device* (PC, Printer, dll).

### 5. Multi-Branch Context, RBAC & Pengalaman Pengguna
- **Multi-Branch Scope**: Mendukung pengelolaan terpusat untuk *Head Office* maupun isolasi akses per cabang spesifik.
- **Role-Based Access Control (RBAC)**: Pengaturan hak akses granular berbasis peran (`administrator`, `branch_user`, `viewer`), pembatasan akses cabang per pengguna, serta pengaturan izin baca/tulis (`asset.write`, dll.).
- **Dual Theme (Dark & Light Mode) + Partial Refresh**: Antarmuka responsif dengan peralihan tema gelap/terang secara *real-time* (termasuk penyesuaian otomatis warna kanvas topologi), pembaruan konten asinkron tanpa mereload *sidebar*, dan indikator *loading* pada setiap aksi.
- **Audit Logs**: Pencatatan seluruh aktivitas sistem (`CREATE`, `UPDATE`, `DELETE`, `CONNECT`, `DISCONNECT`, `MUTASI`, `MAINTENANCE`, `LOGIN`) lengkap dengan waktu kejadian, resolusi cabang pengguna, dan alamat IP client.

---

## Persyaratan Sistem (System Requirements)

### 1. Spesifikasi Perangkat Keras (Minimum & Rekomendasi)

| Komponen | Minimum | Rekomendasi |
| :--- | :--- | :--- |
| **Sistem Operasi** | Debian 12+, Ubuntu 22.04+ | Debian 13 / Ubuntu 24.04 LTS (64-bit) |
| **Processor (CPU)** | 1 vCPU | 2 vCPU |
| **Memori (RAM)** | 512 MB | $\ge 1\text{ GB}$ |
| **Penyimpanan** | 1 GB ruang kosong | $\ge 5\text{ GB}$ (untuk dokumentasi foto fisik, SN & arsip backup) |
| **Jaringan** | Port TCP `3500` terbuka (akses lokal/LAN) | Port `80`/`443` via Reverse Proxy |

### 2. Perangkat Lunak & Runtime Wajib

- **Git**: Untuk mengunduh (*clone*) kode sumber dari repository.
- **Node.js**:
  - **Sangat Direkomendasikan — Node.js v20 LTS atau v22 LTS**: Pustaka `better-sqlite3` sudah menyediakan *prebuilt binary* untuk versi ini sehingga `npm install` berjalan cepat tanpa kompilasi C++.
  - **Node.js v24 / v26+**: Tetap didukung, namun **wajib** memasang paket *C/C++ build tools* (`make`, `g++`, `python3`) terlebih dahulu agar `node-gyp` dapat membangun modul SQLite.
- **npm**: v10 atau lebih baru (otomatis terpasang bersama Node.js).

---

## Persiapan Environment (Prasyarat)

### A. Linux (Debian 12/13 & Ubuntu 22.04/24.04 LTS)

1. **Perbarui Repositori dan Pasang Paket Dasar & Compiler**
   Jalankan perintah berikut sebagai `root` atau menggunakan `sudo`:
   ```bash
   sudo apt update
   sudo apt install -y git curl build-essential python3
   ```
   > *Catatan: Paket `build-essential` (berisi `make` dan `g++`) serta `python3` mencegah error kompilasi `better-sqlite3` apabila server menggunakan Node.js versi terbaru.*

2. **Pasang Node.js v22 LTS (via NodeSource)**
   Jika Node.js belum terpasang di server, jalankan:
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
   sudo apt install -y nodejs
   ```

3. **Verifikasi Instalasi**
   Pastikan `git`, `node`, `npm`, dan `make` sudah terbaca oleh sistem:
   ```bash
   git --version
   node -v
   npm -v
   make --version
   ```

---

## Cara Instalasi & Menjalankan Aplikasi

1. **Clone Repository**
   Masuk ke direktori tujuan instalasi (misalnya `/var/www` di Linux), lalu lakukan *clone*:
   ```bash
   cd /var/www
   git clone https://github.com/deepstruct-ilyasa/simajar.git
   cd simajar
   ```

2. **Install Dependencies**
   Unduh seluruh pustaka yang dibutuhkan sesuai `package.json`:
   ```bash
   npm install
   ```

3. **Jalankan Aplikasi**
   Jalankan entry point utama aplikasi:
   ```bash
   node ilyasa-app.js
   ```
   *(Atau jalankan `npm run dev` untuk mode pengembangan dengan watcher CSS & `nodemon`.)*

   Jika berhasil, terminal akan menampilkan pesan:
   ```text
   Server berjalan di http://0.0.0.0:3500
   ```

   **Inisialisasi Otomatis pada Saat Pertama Kali Dijalankan:**
   - Membuat direktori `database/` dan file database `database/simajar.db` (dengan mode *WAL* aktif).
   - Membuat direktori `public/uploads/` untuk menyimpan foto fisik dan foto Serial Number perangkat/aset.
   - Membuat direktori `backups/` untuk menyimpan hasil arsip backup system.
   - Membangun seluruh struktur tabel dan mengisi data master bawaan (*Branch `HO`*, *Device Types*, *Asset Types*, *Brands*, serta akun *Administrator*).

4. **Buka Aplikasi di Browser**
   - Akses dari komputer lokal: `http://localhost:3500`
   - Akses dari komputer lain dalam jaringan (LAN/VPN): `http://<IP-ADDRESS-SERVER>:3500`

---

## Akun Login Default & Keamanan Awal

Setelah halaman login terbuka, masuk menggunakan akun administrator bawaan sistem:

| Parameter | Nilai Default |
| :--- | :--- |
| **Username** | `admin` |
| **Password** | `admin123` |
| **Role** | `administrator` (Akses seluruh cabang & seluruh menu) |

> **Rekomendasi Keamanan:**
> 1. Segera ganti password akun `admin` atau buat akun administrator personal melalui menu **Pengguna & Hak Akses** setelah login pertama kali.
> 2. Pastikan firewall server hanya mengizinkan akses ke port `3500` dari jaringan internal/VPN yang terpercaya.

---

## Menjalankan di Background (Production)

Agar aplikasi tetap berjalan otomatis di latar belakang meskipun terminal ditutup atau server di-restart, gunakan **Systemd** pada Linux.

### 1. Menggunakan Systemd (Linux)

1. **Buat File Konfigurasi Service**
   ```bash
   sudo nano /etc/systemd/system/simajar.service
   ```

2. **Salin Konfigurasi Berikut** *(sesuaikan `WorkingDirectory` jika lokasi folder berbeda)*:
   ```ini
   [Unit]
   Description=SIMAJAR - Sistem Informasi Manajemen Aset Jaringan
   After=network.target

   [Service]
   Type=simple
   User=root
   WorkingDirectory=/var/www/simajar
   ExecStart=/usr/bin/node /var/www/simajar/ilyasa-app.js
   Restart=always
   RestartSec=5
   Environment=NODE_ENV=production

   [Install]
   WantedBy=multi-user.target
   ```

3. **Aktifkan dan Jalankan Service**
   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now simajar
   sudo systemctl status simajar
   ```

4. **Perintah Manajemen Service Sehari-hari**
   - Melihat log aplikasi: `sudo journalctl -u simajar -f`
   - Restart setelah update kode (`git pull`): `sudo systemctl restart simajar`
   - Menghentikan aplikasi: `sudo systemctl stop simajar`

### 2. Menggunakan Nginx Reverse Proxy (Opsional)

Jika ingin mengakses aplikasi menggunakan domain atau tanpa mengetik `:3500` di belakang URL:

```nginx
server {
    listen 80;
    server_name simajar.domain-anda.local;

    client_max_body_size 0;

    location / {
        proxy_pass http://127.0.0.1:3500;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

---

## Backup & Restore Data

SIMAJAR menyediakan fitur **Backup & Restore** terintegrasi di menu **Pengaturan & Sistem** untuk membuat dan memulihkan arsip `.zip` berisi snapshot konsisten database SQLite (`database/simajar.db`), `manifest.json`, serta seluruh folder media (`public/uploads/` dan `public/img/`).

### Fitur Utama Backup & Restore
- **Snapshot Konsisten via SQLite Backup API**: Membuat cadangan database secara aman tanpa menghentikan operasional server.
- **Restore Atomik & Safety Backup**: Memvalidasi integritas database di dalam arsip `.zip` (`integrity_check`), membuat *safety backup* otomatis sebelum pemulihan, menyalin database secara atomik tanpa mematikan proses Node.js, serta memulihkan folder media.
- **Unduh, Hapus & Upload Restore**: Mendukung pengunduhan arsip `.zip`, penghapusan arsip lama, serta *upload* file `.zip` dari komputer lokal tanpa pembatasan ukuran file.

### Backup & Restore Manual via CLI (Opsional)

1. **Backup Manual Folder Database & Uploads:**
   ```bash
   sudo systemctl stop simajar
   tar -czvf backup-simajar-$(date +%Y%m%d).tar.gz database/ public/uploads/
   sudo systemctl start simajar
   ```

2. **Restore Manual dari Arsip `.tar.gz`:**
   ```bash
   sudo systemctl stop simajar
   tar -xzvf backup-simajar-YYYYMMDD.tar.gz -C /var/www/simajar/
   sudo systemctl start simajar
   ```

---

## Struktur Direktori Proyek

```text
simajar/
├── backups/              # Arsip snapshot .zip & file sementara
├── controllers/          # Logika bisnis & handler request (aset, perangkat, topologi, RBAC, backup, log)
├── database/             # File database SQLite (otomatis dibuat saat runtime)
├── middlewares/          # Autentikasi, validasi session, RBAC permission, & konteks cabang
├── public/               # Aset statis frontend (JS QRCode, Vis.js, CSS) & folder uploads/
│   ├── css/              # Komponen CSS & hasil kompilasi Tailwind
│   ├── img/              # Ikon, profil user, & dokumentasi
│   ├── js/               # Komponen JS (chart, html5, qrcode, loader, lucide, vis-network)
│   └── uploads/          # Kumpulan foto fisik & stiker SN aset/perangkat
├── routes/               # Definisi endpoint routing Express
├── utils/                # Fungsi pembantu (audit logger, helper, dll.)
├── views/                # Template halaman antarmuka EJS
│   ├── partials/         # Komponen layout (header, sidebar, footer, alert modal)
│   ├── assets/           # Halaman aset & manufaktur
│   ├── audits/           # Halaman audit stock opname
│   ├── faceplates/       # Halaman custom & visual faceplate perangkat
│   ├── maintenances/     # Halaman pemeliharaan & backup/restore sistem
│   └── profile/          # Halaman profil pengguna
├── .gitignore            # Daftar file/folder yang dikecualikan dari Git
├── ilyasa-app.js         # Entry point server Express (Port 3500)
├── db.js                 # Koneksi SQLite, skema tabel, & data seed awal
├── package.json          # Metadata proyek & daftar dependensi
└── README.md             # Dokumentasi instalasi & penggunaan
```

---

## Troubleshooting Umum

| Gejala / Error | Penyebab | Solusi |
| :--- | :--- | :--- |
| `gyp ERR! stack Error: not found: make` saat `npm install` | Server menggunakan Node.js versi terbaru tanpa *prebuilt binary* dan belum memiliki compiler C/C++. | Jalankan `sudo apt update && sudo apt install -y build-essential python3`, lalu ulangi `npm install`. |
| `Error: listen EADDRINUSE: address already in use 0.0.0.0:3500` | Port `3500` sudah digunakan oleh proses lain atau instance aplikasi sebelumnya masih berjalan. | Cek proses dengan `lsof -i :3500` atau `ss -tulpn \| grep 3500`, lalu hentikan proses lama sebelum menjalankan ulang. |
| `sh: 1: nodemon: not found` saat `npm run dev` | Paket `nodemon` belum terpasang secara lokal/global. | Gunakan perintah `node ilyasa-app.js` untuk menjalankan aplikasi. |
| Halaman tidak bisa dibuka dari komputer lain | Firewall pada server memblokir port `3500`. | Izinkan port `3500` pada firewall (contoh UFW: `sudo ufw allow 3500/tcp`). |