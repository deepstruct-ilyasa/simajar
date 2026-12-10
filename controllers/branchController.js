const ExcelJS = require('exceljs');
const db = require('../db');
const { logAudit } = require('../utils/auditLogger');

exports.index = (req, res) => {
  const accessibleBranches = req.accessibleBranches || [];
  let query = `
    SELECT b.*, COUNT(d.id) as device_count
    FROM branches b
    LEFT JOIN assets a ON a.branch_id = b.id
    LEFT JOIN devices d ON d.asset_id = a.id
  `;
  const params = [];

  if (req.user.role !== 'administrator' && req.user.all_branches !== 1) {
    if (accessibleBranches.length === 0) {
      query += ' WHERE 1 = 0';
    } else {
      const placeholders = accessibleBranches.map(() => '?').join(',');
      query += ` WHERE b.id IN (${placeholders})`;
      params.push(...accessibleBranches.map(b => b.id));
    }
  }

  query += ' GROUP BY b.id ORDER BY b.branch_name ASC';
  const branches = db.prepare(query).all(...params);

  res.render('branches', {
    title: 'Master Cabang',
    activeMenu: 'branches',
    branches,
    errorMsg: req.query.error || null
  });
};

exports.store = (req, res) => {
  const { branch_code, branch_name, address } = req.body;
  try {
    const info = db.prepare(`
      INSERT INTO branches (branch_code, branch_name, address)
      VALUES (?, ?, ?)
    `).run(branch_code.trim().toUpperCase(), branch_name.trim(), address ? address.trim() : null);

    logAudit(req, {
      action: 'CREATE',
      entityType: 'branch',
      entityId: info.lastInsertRowid,
      branchId: info.lastInsertRowid,
      description: `Menambahkan cabang baru [${branch_code.trim().toUpperCase()}] ${branch_name.trim()}.`
    });
    res.redirect('/branches');
  } catch (err) {
    res.redirect('/branches?error=' + encodeURIComponent('Kode cabang sudah terdaftar! Gunakan kode lain.'));
  }
};

exports.update = (req, res) => {
  const { branch_code, branch_name, address } = req.body;
  try {
    db.prepare(`
      UPDATE branches
      SET branch_code = ?, branch_name = ?, address = ?
      WHERE id = ?
    `).run(branch_code.trim().toUpperCase(), branch_name.trim(), address ? address.trim() : null, req.params.id);

    logAudit(req, {
      action: 'UPDATE',
      entityType: 'branch',
      entityId: req.params.id,
      branchId: req.params.id,
      description: `Memperbarui data cabang [${branch_code.trim().toUpperCase()}] ${branch_name.trim()}.`
    });
    res.redirect('/branches');
  } catch (err) {
    res.redirect('/branches?error=' + encodeURIComponent('Gagal update: Kode cabang sudah digunakan oleh cabang lain!'));
  }
};

exports.destroy = (req, res) => {
  const usage = db.prepare('SELECT COUNT(*) as total FROM assets WHERE branch_id = ?').get(req.params.id);
  if (usage.total > 0) {
    return res.redirect('/branches?error=' + encodeURIComponent(`Tidak bisa dihapus! Masih ada ${usage.total} unit aset terdaftar di cabang ini.`));
  }

  const target = db.prepare('SELECT branch_code, branch_name FROM branches WHERE id = ?').get(req.params.id);
  db.prepare('DELETE FROM branches WHERE id = ?').run(req.params.id);

  if (target) {
    logAudit(req, {
      action: 'DELETE',
      entityType: 'branch',
      entityId: req.params.id,
      description: `Menghapus cabang [${target.branch_code}] ${target.branch_name}.`
    });
  }
  res.redirect('/branches');
};

exports.exportBranchesExcel = async (req, res) => {
  try {
    const accessibleBranches = req.accessibleBranches || [];
    const searchFilter = String(req.query.q || '').trim().toLowerCase();

    const conditions = [];
    const params = [];

    // Filter hak akses cabang (sama persis dengan exports.index)
    if (req.user.role !== 'administrator' && req.user.all_branches !== 1) {
      if (accessibleBranches.length === 0) {
        conditions.push('1 = 0');
      } else {
        const placeholders = accessibleBranches.map(() => '?').join(',');
        conditions.push(`b.id IN (${placeholders})`);
        params.push(...accessibleBranches.map(b => b.id));
      }
    }

    if (searchFilter) {
      const likeTerm = `%${searchFilter}%`;
      conditions.push(`(
        LOWER(COALESCE(b.branch_code, '')) LIKE ? OR
        LOWER(COALESCE(b.branch_name, '')) LIKE ? OR
        LOWER(COALESCE(b.address, '')) LIKE ?
      )`);
      params.push(likeTerm, likeTerm, likeTerm);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const branches = db.prepare(`
      SELECT
        b.*,
        COUNT(DISTINCT a.id) AS asset_count,
        COUNT(DISTINCT d.id) AS device_count
      FROM branches b
      LEFT JOIN assets a ON a.branch_id = b.id
      LEFT JOIN devices d ON d.asset_id = a.id
      ${whereClause}
      GROUP BY b.id
      ORDER BY b.branch_name ASC
    `).all(...params);

    let orgName = res.locals?.appSettings?.organization_name || 'SIMAJAR Network Inventory';
    try {
      const settingRow = db.prepare(`
        SELECT setting_value FROM app_settings 
        WHERE setting_key IN ('organization_name', 'org_name', 'company_name') 
        LIMIT 1
      `).get();
      if (settingRow?.setting_value) orgName = settingRow.setting_value;
    } catch (_) {}

    const totalBranches = branches.length;
    const totalAssets = branches.reduce((sum, b) => sum + (Number(b.asset_count) || 0), 0);
    const totalDevices = branches.reduce((sum, b) => sum + (Number(b.device_count) || 0), 0);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = orgName;
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Master Cabang', {
      views: [{ state: 'frozen', xSplit: 2, ySplit: 7, topLeftCell: 'C8', activeCell: 'A8', showGridLines: true }]
    });

    const columns = [
      { key: 'no', header: 'No', width: 6, align: 'center' },
      { key: 'branch_code', header: 'Kode Cabang', width: 16, align: 'center' },
      { key: 'branch_name', header: 'Nama Cabang', width: 30, align: 'left' },
      { key: 'address', header: 'Alamat Lokasi', width: 90, align: 'left' },
      { key: 'asset_count', header: 'Total Aset', width: 18, align: 'center' },
      { key: 'device_count', header: 'Perangkat Terpasang', width: 20, align: 'center' },
      { key: 'created_at', header: 'Tanggal Terdaftar', width: 18, align: 'center' }
    ];

    columns.forEach((col, i) => {
      sheet.getColumn(i + 1).width = col.width;
    });

    const totalCols = columns.length;

    // 1. Banner Judul
    sheet.mergeCells(1, 1, 1, totalCols);
    const titleCell = sheet.getCell(1, 1);
    titleCell.value = `LAPORAN MASTER CABANG & LOKASI — ${String(orgName).toUpperCase()}`;
    titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    sheet.getRow(1).height = 30;
    sheet.getRow(2).height = 8;

    // 2. Metadata & Ringkasan Statistik
    const exportTimeStr = new Date().toLocaleString('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Jakarta'
    });

    const metaRows = [
      {
        r: 3,
        l1: 'Ringkasan Data',
        v1: `${totalBranches} Cabang  |  ${totalAssets} Unit Aset  |  ${totalDevices} Perangkat Jaringan`,
        l2: 'Filter Pencarian',
        v2: searchFilter ? `"${req.query.q}"` : 'Semua Cabang Terakses'
      },
      {
        r: 4,
        l1: 'Diekspor Oleh',
        v1: `${req.user?.full_name || 'System'}  (${exportTimeStr} WIB)`,
        l2: 'Sumber Data',
        v2: 'Master Cabang'
      }
    ];

    metaRows.forEach(item => {
      const row = sheet.getRow(item.r);
      row.height = 20;

      sheet.mergeCells(item.r, 1, item.r, 2);
      sheet.mergeCells(item.r, 3, item.r, 4);
      sheet.mergeCells(item.r, 5, item.r, 5);
      sheet.mergeCells(item.r, 6, item.r, totalCols);

      const cL1 = sheet.getCell(item.r, 1);
      const cV1 = sheet.getCell(item.r, 3);
      const cL2 = sheet.getCell(item.r, 5);
      const cV2 = sheet.getCell(item.r, 6);

      cL1.value = item.l1;
      cV1.value = `:  ${item.v1}`;
      cL2.value = item.l2;
      cV2.value = `:  ${item.v2}`;

      [cL1, cL2].forEach(c => {
        c.font = { bold: true, size: 10, color: { argb: 'FF334155' } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
        c.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      });
      [cV1, cV2].forEach(c => {
        c.font = { size: 10, color: { argb: 'FF0F172A' } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        c.alignment = { vertical: 'middle', horizontal: 'left' };
      });
    });

    sheet.getRow(5).height = 8;
    sheet.getRow(6).height = 8;

    // 3. Header Tabel Data (Baris 7)
    const headerRowNum = 7;
    const firstDataRowNum = 8;
    const headerRow = sheet.getRow(headerRowNum);
    headerRow.height = 26;

    columns.forEach((col, idx) => {
      const cell = sheet.getCell(headerRowNum, idx + 1);
      cell.value = col.header;
      cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF94A3B8' } },
        bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
        left: { style: 'thin', color: { argb: 'FF475569' } },
        right: { style: 'thin', color: { argb: 'FF475569' } }
      };
    });

    sheet.autoFilter = {
      from: { row: headerRowNum, column: 1 },
      to: { row: headerRowNum, column: totalCols }
    };

    // 4. Isi Baris Data Cabang
    branches.forEach((br, idx) => {
      const rNum = firstDataRowNum + idx;
      const row = sheet.getRow(rNum);
      const addrText = String(br.address || '').trim() || '-';
      row.height = addrText.length > 48 ? 30 : 21;

      const rowValues = [
        idx + 1,
        br.branch_code || '-',
        br.branch_name || '-',
        addrText,
        Number(br.asset_count) || 0,
        Number(br.device_count) || 0,
        br.created_at || '-'
      ];

      columns.forEach((col, colIdx) => {
        const cell = sheet.getCell(rNum, colIdx + 1);
        cell.value = rowValues[colIdx];
        cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
        cell.alignment = {
          vertical: 'middle',
          horizontal: col.align,
          indent: col.align === 'left' ? 1 : 0,
          wrapText: col.key === 'address'
        };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
        };

        if (idx % 2 === 1) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        }

        if (col.key === 'branch_code') {
          cell.font = { name: 'Consolas', size: 10, bold: true, color: { argb: 'FF047857' } };
        } else if (col.key === 'branch_name') {
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
        } else if (col.key === 'asset_count' || col.key === 'device_count') {
          cell.numFmt = '#,##0';
          cell.font = { name: 'Consolas', size: 10, bold: true, color: { argb: 'FF0369A1' } };
        }
      });
    });

    // 5. Baris Total di Paling Bawah (TOTAL | Jumlah Cabang | Total Aset | Total Perangkat)
    const lastDataRowNum = firstDataRowNum + branches.length - 1;
    const totalRowNum = branches.length > 0 ? lastDataRowNum + 1 : firstDataRowNum;
    const totalRow = sheet.getRow(totalRowNum);
    totalRow.height = 24;

    sheet.mergeCells(totalRowNum, 1, totalRowNum, 3);
    const totalLabelCell = sheet.getCell(totalRowNum, 1);
    totalLabelCell.value = 'TOTAL';
    totalLabelCell.font = { bold: true, size: 10, color: { argb: 'FF0F172A' } };
    totalLabelCell.alignment = { vertical: 'middle', horizontal: 'right', indent: 1 };

    const totalBranchCell = sheet.getCell(totalRowNum, 4);
    totalBranchCell.value = branches.length > 0
      ? { formula: `COUNTA(B${firstDataRowNum}:B${lastDataRowNum})`, result: totalBranches }
      : 0;
    totalBranchCell.numFmt = '#,##0" Cabang"';
    totalBranchCell.font = { name: 'Consolas', bold: true, size: 10, color: { argb: 'FF334155' } };
    totalBranchCell.alignment = { vertical: 'middle', horizontal: 'center' };

    const totalAssetCell = sheet.getCell(totalRowNum, 5);
    totalAssetCell.value = branches.length > 0
      ? { formula: `SUM(E${firstDataRowNum}:E${lastDataRowNum})`, result: totalAssets }
      : 0;
    totalAssetCell.numFmt = '#,##0';
    totalAssetCell.font = { name: 'Consolas', bold: true, size: 10.5, color: { argb: 'FF047857' } };
    totalAssetCell.alignment = { vertical: 'middle', horizontal: 'center' };

    const totalDevCell = sheet.getCell(totalRowNum, 6);
    totalDevCell.value = branches.length > 0
      ? { formula: `SUM(F${firstDataRowNum}:F${lastDataRowNum})`, result: totalDevices }
      : 0;
    totalDevCell.numFmt = '#,##0';
    totalDevCell.font = { name: 'Consolas', bold: true, size: 10.5, color: { argb: 'FF0369A1' } };
    totalDevCell.alignment = { vertical: 'middle', horizontal: 'center' };

    for (let c = 1; c <= totalCols; c++) {
      const cell = sheet.getCell(totalRowNum, c);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      cell.border = {
        top: { style: 'medium', color: { argb: 'FF94A3B8' } },
        bottom: { style: 'double', color: { argb: 'FF0F172A' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
      };
    }

    logAudit(req, {
      action: 'EXPORT',
      entityType: 'branch',
      description: `Mengekspor data master cabang ke Excel (${totalBranches} cabang).`
    });

    const dateTag = new Date().toISOString().slice(0, 10);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Master_Cabang_${dateTag}.xlsx"`
    );

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('Gagal mengekspor data cabang ke Excel:', err);
    res.status(500).send('Terjadi kesalahan saat mengekspor data cabang ke Excel.');
  }
};