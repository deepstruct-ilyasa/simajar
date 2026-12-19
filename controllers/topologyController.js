const db = require('../db');

exports.index = (req, res) => {
  const branches = req.accessibleBranches || db.prepare('SELECT * FROM branches ORDER BY branch_name ASC').all();
  let selectedBranchId = req.selectedBranchId || req.query.branch_id || 'all';

  // Validasi scope cabang jika branch_id dikirim melalui query string
  if (selectedBranchId !== 'all' && selectedBranchId !== 'none') {
    const allowed = branches.some(b => String(b.id) === String(selectedBranchId));
    if (!allowed) {
      selectedBranchId = 'none';
    }
  }

  // 1. Ambil daftar perangkat beserta agregasi port aktif dalam 1x query (tanpa subquery N+1)
  let deviceQuery = `
    SELECT
      d.id, d.asset_id, d.hostname, d.ip_address, d.room_location, d.created_at,
      a.asset_code, a.branch_id, a.device_type_id, a.brand_id, a.model_id,
      a.serial_number, a.mac_address, a.status AS asset_status, a.condition AS asset_condition,
      a.physical_photo, a.sn_photo,
      b.branch_code, b.branch_name,
      dt.type_name, dt.is_switch, dt.topology_accent_color, dt.topology_icon_svg,
      br.brand_name AS brand,
      dm.model_name AS model,
      COALESCE(dm.switch_management, 'Managed') AS switch_management,
      COALESCE(dm.is_poe, 0) AS is_poe,
      COALESCE(dm.port_layout, '2_row') AS port_layout,
      COALESCE(dm.faceplate_template, 'rackmount') AS faceplate_template,
      COALESCE(ap.active_ports_count, 0) AS active_ports_count
    FROM devices d
    JOIN assets a ON d.asset_id = a.id
    JOIN branches b ON a.branch_id = b.id
    JOIN device_types dt ON a.device_type_id = dt.id
    LEFT JOIN brands br ON a.brand_id = br.id
    LEFT JOIN device_models dm ON a.model_id = dm.id
    LEFT JOIN (
      SELECT
        p.device_id,
        COUNT(DISTINCT p.id) AS active_ports_count
      FROM device_ports p
      JOIN connections c ON (p.id = c.source_port_id OR p.id = c.target_port_id)
      GROUP BY p.device_id
    ) ap ON ap.device_id = d.id
  `;

  const params = [];
  if (selectedBranchId === 'none' || branches.length === 0) {
    deviceQuery += ' WHERE 1 = 0';
  } else if (selectedBranchId !== 'all') {
    deviceQuery += ' WHERE a.branch_id = ?';
    params.push(selectedBranchId);
  } else {
    const placeholders = branches.map(() => '?').join(',');
    deviceQuery += ` WHERE a.branch_id IN (${placeholders})`;
    params.push(...branches.map(b => b.id));
  }
  deviceQuery += ' ORDER BY b.branch_name ASC, d.hostname ASC';
  const devices = db.prepare(deviceQuery).all(...params);

  // 2. Ambil seluruh jalur koneksi aktif dari tabel connections & device_ports
  let connQuery = `
    SELECT
      c.id AS connection_id,
      c.cable_type,
      c.link_speed,
      c.vlan_info,
      c.notes,
      c.end_device_info,
      sp.id AS port_a_id,
      sp.port_name AS port_a_name,
      sd.id AS device_a_id,
      sd.hostname AS device_a_hostname,
      sa.branch_id AS device_a_branch_id,
      tp.id AS port_b_id,
      tp.port_name AS port_b_name,
      td.id AS device_b_id,
      td.hostname AS device_b_hostname,
      ta.branch_id AS device_b_branch_id
    FROM connections c
    JOIN device_ports sp ON c.source_port_id = sp.id
    JOIN devices sd ON sp.device_id = sd.id
    JOIN assets sa ON sd.asset_id = sa.id
    LEFT JOIN device_ports tp ON c.target_port_id = tp.id
    LEFT JOIN devices td ON tp.device_id = td.id
    LEFT JOIN assets ta ON td.asset_id = ta.id
  `;

  const connParams = [];
  if (selectedBranchId === 'none' || branches.length === 0) {
    connQuery += ' WHERE 1 = 0';
  } else if (selectedBranchId !== 'all') {
    connQuery += ' WHERE sa.branch_id = ? OR ta.branch_id = ?';
    connParams.push(selectedBranchId, selectedBranchId);
  } else {
    const placeholders = branches.map(() => '?').join(',');
    connQuery += ` WHERE sa.branch_id IN (${placeholders}) OR ta.branch_id IN (${placeholders})`;
    const branchIds = branches.map(b => b.id);
    connParams.push(...branchIds, ...branchIds);
  }
  const connections = db.prepare(connQuery).all(...connParams);

  res.render('topology', {
    title: 'Topologi Jaringan',
    activeMenu: 'topology',
    branches,
    selectedBranchId,
    devices,
    connections
  });
};