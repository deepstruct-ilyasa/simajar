const ExcelJS = require('exceljs');
const db = require('../db');
const { logAudit } = require('../utils/auditLogger');

exports.index = (req, res) => {
  const selectedBranchId = req.selectedBranchId || 'all';
  const accessibleBranches = req.accessibleBranches || [];

  let query = `
    SELECT al.*, b.branch_code, b.branch_name
    FROM audit_logs al
    LEFT JOIN branches b ON al.branch_id = b.id
  `;
  const params = [];

  if (selectedBranchId === 'none') {
    query += ' WHERE 1 = 0';
  } else if (selectedBranchId !== 'all') {
    query += ' WHERE al.branch_id = ?';
    params.push(selectedBranchId);
  } else if (req.user.role !== 'administrator' && req.user.all_branches !== 1) {
    if (accessibleBranches.length === 0) {
      query += ' WHERE 1 = 0';
    } else {
      const placeholders = accessibleBranches.map(() => '?').join(',');
      query += ` WHERE al.branch_id IN (${placeholders})`;
      params.push(...accessibleBranches.map(b => b.id));
    }
  }

  query += ' ORDER BY al.id DESC LIMIT 500';
  const logs = db.prepare(query).all(...params);

  res.render('audit-logs', {
    title: 'Audit Logs',
    activeMenu: 'audit-logs',
    logs
  });
};

exports.exportAuditLogsExcel = async (req, res) => {
  try {
    const selectedBranchId = req.selectedBranchId || 'all';
    const accessibleBranches = req.accessibleBranches || [];
    const searchFilter = String(req.query.q || '').trim().toLowerCase();
    const actionFilter = String(req.query.action || 'all').trim().toUpperCase();

    const conditions = [];
    const params = [];

    // 1. Filter hak akses cabang (sama persis dengan exports.index)
    if (selectedBranchId === 'none') {
      conditions.push('1 = 0');
    } else if (selectedBranchId !== 'all') {
      conditions.push('al.branch_id = ?');
      params.push(selectedBranchId);
    } else if (req.user.role !== 'administrator' && req.user.all_branches !== 1) {
      if (accessibleBranches.length === 0) {
        conditions.push('1 = 0');
      } else {
        const placeholders = accessibleBranches.map(() => '?').join(',');
        conditions.push(`al.branch_id IN (${placeholders})`);
        params.push(...accessibleBranches.map(b => b.id));
      }
    }

    // 2. Filter jenis aksi opsional (CREATE, UPDATE, DELETE, EXPORT, LOGIN, dll.)
    if (actionFilter && actionFilter !== 'ALL') {
      conditions.push('UPPER(COALESCE(al.action, \'\')) = ?');
      params.push(actionFilter);
    }

    // 3. Filter pencarian teks opsional dari UI
    if (searchFilter) {
      const likeTerm = `%${searchFilter}%`;
      conditions.push(`(
        LOWER(COALESCE(al.user_name, al.username, '')) LIKE ? OR
        LOWER(COALESCE(al.action, '')) LIKE ? OR
        LOWER(COALESCE(al.entity_type, '')) LIKE ? OR
        LOWER(COALESCE(al.description, '')) LIKE ? OR
        LOWER(COALESCE(al.ip_address, '')) LIKE ? OR
        LOWER(COALESCE(b.branch_code, '')) LIKE ? OR
        LOWER(COALESCE(b.branch_name, '')) LIKE ?
      )`);
      params.push(likeTerm, likeTerm, likeTerm, likeTerm, likeTerm, likeTerm, likeTerm);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const logs = db.prepare(`
      SELECT al.*, b.branch_code, b.branch_name
      FROM audit_logs al
      LEFT JOIN branches b ON al.branch_id = b.id
      ${whereClause}
      ORDER BY al.id DESC
      LIMIT 2000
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

    let branchScopeLabel = 'Semua Cabang Terakses';
    if (selectedBranchId !== 'all' && selectedBranchId !== 'none') {
      const activeBr = accessibleBranches.find(b => String(b.id) === String(selectedBranchId));
      if (activeBr) branchScopeLabel = `[${activeBr.branch_code}] ${activeBr.branch_name}`;
    }

    const totalLogs = logs.length;
    const countCreate = logs.filter(l => String(l.action || '').toUpperCase() === 'CREATE').length;
    const countUpdate = logs.filter(l => String(l.action || '').toUpperCase() === 'UPDATE').length;
    const countDelete = logs.filter(l => String(l.action || '').toUpperCase() === 'DELETE').length;

    const workbook = new ExcelJS.Workbook();
    workbook.creator = orgName;
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Audit Logs', {
      views: [{ state: 'frozen', xSplit: 2, ySplit: 7, topLeftCell: 'C8', activeCell: 'A8', showGridLines: true }]
    });

    const columns = [
      { key: 'no', header: 'No', width: 6, align: 'center' },
      { key: 'timestamp', header: 'Waktu Aktivitas', width: 22, align: 'center' },
      { key: 'actor', header: 'User', width: 22, align: 'left' },
      { key: 'branch', header: 'Cabang', width: 18, align: 'center' },
      { key: 'action', header: 'Aksi', width: 13, align: 'center' },
      { key: 'entity', header: 'Modul', width: 18, align: 'center' },
      { key: 'description', header: 'Deskripsi Aktivitas', width: 52, align: 'left' },
      { key: 'ip_address', header: 'IP Address', width: 17, align: 'center' }
    ];

    columns.forEach((col, i) => {
      sheet.getColumn(i + 1).width = col.width;
    });

    const totalCols = columns.length;

    // 1. Banner Judul
    sheet.mergeCells(1, 1, 1, totalCols);
    const titleCell = sheet.getCell(1, 1);
    titleCell.value = `LAPORAN RIWAYAT AKTIVITAS SISTEM — ${String(orgName).toUpperCase()}`;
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
    const filterInfo = [
      actionFilter !== 'ALL' ? `Aksi: ${actionFilter}` : 'Semua Aksi',
      searchFilter ? `Pencarian: "${req.query.q}"` : ''
    ].filter(Boolean).join('  |  ');

    const metaRows = [
      {
        r: 3,
        l1: 'Cakupan Cabang',
        v1: branchScopeLabel,
        l2: 'Ringkasan Log',
        v2: `${totalLogs} Log  ( Create: ${countCreate}  |  Update: ${countUpdate}  |  Delete: ${countDelete} )`
      },
      {
        r: 4,
        l1: 'Filter Aktif',
        v1: filterInfo,
        l2: 'Diekspor Oleh',
        v2: `${req.user?.full_name || 'System'}  (${exportTimeStr} WIB)`
      }
    ];

    metaRows.forEach(item => {
      const row = sheet.getRow(item.r);
      row.height = 20;

      sheet.mergeCells(item.r, 1, item.r, 2);
      sheet.mergeCells(item.r, 3, item.r, 5);
      sheet.mergeCells(item.r, 6, item.r, 6);
      sheet.mergeCells(item.r, 7, item.r, totalCols);

      const cL1 = sheet.getCell(item.r, 1);
      const cV1 = sheet.getCell(item.r, 3);
      const cL2 = sheet.getCell(item.r, 6);
      const cV2 = sheet.getCell(item.r, 7);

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

    const ACTION_STYLES = {
      CREATE: { bg: 'FFD1FAE5', text: 'FF047857' },
      UPDATE: { bg: 'FFE0F2FE', text: 'FF0369A1' },
      DELETE: { bg: 'FFFFE4E6', text: 'FFBE123C' },
      EXPORT: { bg: 'FFFEF3C7', text: 'FFB45309' },
      LOGIN:  { bg: 'FFF3E8FF', text: 'FF7E22CE' },
      LOGOUT: { bg: 'FFF1F5F9', text: 'FF475569' }
    };

    const ENTITY_LABELS = {
      asset: 'Master Assets',
      device: 'Devices',
      port: 'Port / Koneksi',
      branch: 'Cabang',
      user: 'Users & Access',
      device_type: 'Jenis Perangkat',
      device_model: 'Model Perangkat',
      brand: 'Brand / Merk',
      settings: 'Pengaturan'
    };

    // 4. Isi Baris Data Audit Logs
    logs.forEach((log, idx) => {
      const rNum = firstDataRowNum + idx;
      const row = sheet.getRow(rNum);
      const descText = String(log.description || '').trim() || '-';
      row.height = descText.length > 60 ? 32 : 21;

      const actionUpper = String(log.action || 'INFO').toUpperCase();
      const actionStyle = ACTION_STYLES[actionUpper] || { bg: 'FFF1F5F9', text: 'FF334155' };

      const actorText = log.user_name || log.full_name || log.username || 'System';
      const branchText = log.branch_code
        ? `[${log.branch_code}] ${log.branch_name || ''}`.trim()
        : 'Global / Sistem';
      const entityKey = String(log.entity_type || '').toLowerCase();
      const entityLabel = ENTITY_LABELS[entityKey] || (log.entity_type || '-');
      const timeText = log.created_at || log.timestamp || '-';

      const rowValues = [
        idx + 1,
        timeText,
        actorText,
        branchText,
        actionUpper,
        entityLabel,
        descText,
        log.ip_address || '-'
      ];

      columns.forEach((col, colIdx) => {
        const cell = sheet.getCell(rNum, colIdx + 1);
        cell.value = rowValues[colIdx];
        cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
        cell.alignment = {
          vertical: 'middle',
          horizontal: col.align,
          indent: col.align === 'left' ? 1 : 0,
          wrapText: col.key === 'description'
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

        if (col.key === 'timestamp' || col.key === 'ip_address') {
          cell.font = { name: 'Consolas', size: 9.5, color: { argb: 'FF334155' } };
        } else if (col.key === 'actor') {
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
        } else if (col.key === 'action') {
          cell.font = { bold: true, size: 9.5, color: { argb: actionStyle.text } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: actionStyle.bg } };
        }
      });
    });

    logAudit(req, {
      action: 'EXPORT',
      entityType: 'audit_log',
      branchId: selectedBranchId !== 'all' && selectedBranchId !== 'none' ? Number(selectedBranchId) : null,
      description: `Mengekspor riwayat Audit Logs ke Excel (${totalLogs} baris).`
    });

    const branchTag = selectedBranchId !== 'all' && selectedBranchId !== 'none'
      ? (accessibleBranches.find(b => String(b.id) === String(selectedBranchId))?.branch_code || 'CABANG')
      : 'ALL_CABANG';
    const dateTag = new Date().toISOString().slice(0, 10);

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Audit_Logs_${branchTag}_${dateTag}.xlsx"`
    );

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('Gagal mengekspor Audit Logs ke Excel:', err);
    res.status(500).send('Terjadi kesalahan saat mengekspor Audit Logs ke Excel.');
  }
};