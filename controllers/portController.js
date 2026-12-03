const db = require('../db');
const { logAudit } = require('../utils/auditLogger');

// Tampilkan halaman visual Faceplate & Port sebuah device
exports.showVisual = (req, res) => {
  const deviceId = req.params.id;
  const device = db.prepare(`
    SELECT d.id, d.asset_id, d.hostname, d.ip_address, d.room_location, d.created_at,
      a.branch_id, a.device_type_id, a.brand_id, a.model_id,
      a.asset_code, a.serial_number, a.mac_address,
      a.status AS asset_status,
      a.condition AS asset_condition,
      a.physical_photo, a.sn_photo,
      b.branch_code, b.branch_name,
      dt.type_name, dt.is_switch,
      br.brand_name AS brand,
      dm.model_name AS model,
      COALESCE(dm.switch_management, 'Managed') AS switch_management,
      COALESCE(dm.is_poe, 0) AS is_poe,
      COALESCE(dm.port_layout, '2_row') AS port_layout,
      COALESCE(dm.faceplate_template, 'rackmount') AS faceplate_template
    FROM devices d
    JOIN assets a ON d.asset_id = a.id
    JOIN branches b ON a.branch_id = b.id
    JOIN device_types dt ON a.device_type_id = dt.id
    LEFT JOIN brands br ON a.brand_id = br.id
    LEFT JOIN device_models dm ON a.model_id = dm.id
    WHERE d.id = ?
  `).get(deviceId);

  if (!device) return res.redirect('/devices');

  if (!req.canAccessBranch(device.branch_id)) {
    return res.status(403).render('forbidden', {
      title: '403 Akses Ditolak',
      message: 'Anda tidak memiliki hak akses untuk melihat visual perangkat pada cabang ini.'
    });
  }

  const rawPorts = db.prepare(`
    SELECT dp.*,
      c.id AS connection_id, c.id AS conn_id,
      c.source_port_id, c.target_port_id, c.end_device_info,
      c.cable_type, c.link_speed, c.vlan_info, c.notes,
      CASE
        WHEN c.source_port_id = dp.id THEN c.target_port_id
        WHEN c.target_port_id = dp.id THEN c.source_port_id
        ELSE NULL
      END AS peer_port_id,
      CASE
        WHEN c.target_port_id = dp.id AND c.source_port_id IS NOT NULL THEN 'downlink'
        ELSE 'uplink'
      END AS link_role
    FROM device_ports dp
    LEFT JOIN connections c ON (c.source_port_id = dp.id OR c.target_port_id = dp.id)
    WHERE dp.device_id = ?
    ORDER BY
      CASE dp.port_type
        WHEN 'RJ45' THEN 1
        WHEN 'SFP' THEN 2
        WHEN 'SFP+' THEN 3
        WHEN 'QSFP+' THEN 4
        WHEN 'QSFP28' THEN 5
        ELSE 6
      END,
      dp.port_number ASC
  `).all(deviceId);

  const ports = rawPorts.map(p => {
    if (p.peer_port_id) {
      const peer = db.prepare(`
        SELECT dp.port_name, dp.port_type, d.id AS device_id, d.hostname, b.branch_code
        FROM device_ports dp
        JOIN devices d ON dp.device_id = d.id
        JOIN assets a ON d.asset_id = a.id
        JOIN branches b ON a.branch_id = b.id
        WHERE dp.id = ?
      `).get(p.peer_port_id);
      return {
        ...p,
        peer,
        peer_device_id: peer ? peer.device_id : null,
        peer_device_hostname: peer ? peer.hostname : null,
        peer_port_name: peer ? peer.port_name : null
      };
    }
    return {
      ...p,
      peer: null,
      peer_device_id: null,
      peer_device_hostname: null,
      peer_port_name: null
    };
  });

  const portGroups = {
    RJ45: ports.filter(p => p.port_type === 'RJ45'),
    SFP: ports.filter(p => p.port_type === 'SFP'),
    'SFP+': ports.filter(p => p.port_type === 'SFP+'),
    'QSFP+': ports.filter(p => p.port_type === 'QSFP+'),
    QSFP28: ports.filter(p => p.port_type === 'QSFP28')
  };

  const peerDevices = db.prepare(`
    SELECT d.id, d.hostname, d.room_location, dt.type_name
    FROM devices d
    JOIN assets a ON d.asset_id = a.id
    JOIN device_types dt ON a.device_type_id = dt.id
    WHERE a.branch_id = ? AND d.id != ?
    ORDER BY d.hostname ASC
  `).all(device.branch_id, deviceId);

  res.render('device-visual', {
    title: `Visual Faceplate - ${device.hostname}`,
    activeMenu: 'devices',
    device,
    ports,
    portGroups,
    peerDevices,
    errorMsg: req.query.error || null
  });
};

// API JSON: Daftar port kosong dari perangkat tujuan pada modal koneksi
exports.getAvailablePorts = (req, res) => {
  const { deviceId } = req.params;
  const excludePortId = req.query.exclude_port_id ? Number(req.query.exclude_port_id) : null;

  const targetDevice = db.prepare(`
    SELECT d.id, a.branch_id
    FROM devices d
    JOIN assets a ON d.asset_id = a.id
    WHERE d.id = ?
  `).get(deviceId);

  if (!targetDevice) {
    return res.status(404).json([]);
  }

  if (!req.canAccessBranch(targetDevice.branch_id)) {
    return res.status(403).json([]);
  }

  const ports = db.prepare(`
    SELECT dp.id, dp.port_number, dp.port_name, dp.port_type, dp.port_capacity
    FROM device_ports dp
    WHERE dp.device_id = ?
      AND dp.id NOT IN (
        SELECT source_port_id FROM connections WHERE source_port_id IS NOT NULL
        UNION
        SELECT target_port_id FROM connections WHERE target_port_id IS NOT NULL
      )
      ${excludePortId ? 'AND dp.id != ?' : ''}
    ORDER BY
      CASE dp.port_type
        WHEN 'RJ45' THEN 1
        WHEN 'SFP' THEN 2
        WHEN 'SFP+' THEN 3
        WHEN 'QSFP+' THEN 4
        WHEN 'QSFP28' THEN 5
        ELSE 6
      END,
      dp.port_number ASC
  `).all(...(excludePortId ? [deviceId, excludePortId] : [deviceId]));

  return res.json(ports);
};

// Simpan atau Perbarui Koneksi Port (POST /ports/:portId/connect)
// Konvensi Baku: source_port_id = Uplink (Posisi Atas), target_port_id = Downlink (Posisi Bawah)
exports.savePortConnection = (req, res) => {
  const { portId } = req.params;
  const {
    port_name,
    connection_mode,
    link_role,
    target_port_id,
    end_device_info,
    cable_type,
    link_speed,
    vlan_info,
    notes
  } = req.body;

  const port = db.prepare(`
    SELECT dp.*, d.id AS device_id, d.hostname, a.branch_id
    FROM device_ports dp
    JOIN devices d ON dp.device_id = d.id
    JOIN assets a ON d.asset_id = a.id
    WHERE dp.id = ?
  `).get(portId);

  if (!port) return res.redirect('/devices');

  const deviceId = req.params.deviceId || req.body.device_id || port.device_id;

  if (!req.canAccessBranch(port.branch_id)) {
    return res.status(403).render('forbidden', {
      title: '403 Akses Ditolak',
      message: 'Anda tidak memiliki hak akses untuk mengubah koneksi pada cabang ini.'
    });
  }

  const isCurrentDeviceDownlink = link_role === 'downlink';

  const tx = db.transaction(() => {
    if (port_name && port_name.trim() !== '') {
      db.prepare('UPDATE device_ports SET port_name = ? WHERE id = ?').run(port_name.trim(), portId);
    }

    db.prepare('DELETE FROM connections WHERE source_port_id = ? OR target_port_id = ?').run(portId, portId);

    if (connection_mode === 'device' && target_port_id) {
      if (String(target_port_id) === String(portId)) {
        throw new Error('Port tidak dapat dihubungkan ke dirinya sendiri.');
      }

      const targetPort = db.prepare(`
        SELECT dp.id, a.branch_id
        FROM device_ports dp
        JOIN devices d ON dp.device_id = d.id
        JOIN assets a ON d.asset_id = a.id
        WHERE dp.id = ?
      `).get(target_port_id);

      if (!targetPort || !req.canAccessBranch(targetPort.branch_id)) {
        throw new Error('Port tujuan tidak valid atau berada di luar hak akses cabang Anda.');
      }

      db.prepare('DELETE FROM connections WHERE source_port_id = ? OR target_port_id = ?').run(target_port_id, target_port_id);

      // source_port_id selalu menyimpan sisi Uplink (Atas), target_port_id menyimpan sisi Downlink (Bawah)
      const uplinkPortId = isCurrentDeviceDownlink ? target_port_id : portId;
      const downlinkPortId = isCurrentDeviceDownlink ? portId : target_port_id;

      db.prepare(`
        INSERT INTO connections (source_port_id, target_port_id, end_device_info, cable_type, link_speed, vlan_info, notes)
        VALUES (?, ?, NULL, ?, ?, ?, ?)
      `).run(uplinkPortId, downlinkPortId, cable_type || 'UTP Cat6', link_speed || '1G', vlan_info || null, notes || null);
    } else if (connection_mode === 'end_device' && end_device_info && end_device_info.trim() !== '') {
      db.prepare(`
        INSERT INTO connections (source_port_id, target_port_id, end_device_info, cable_type, link_speed, vlan_info, notes)
        VALUES (?, NULL, ?, ?, ?, ?, ?)
      `).run(portId, end_device_info.trim(), cable_type || 'UTP Cat6', link_speed || '1G', vlan_info || null, notes || null);
    }
  });

  try {
    tx();
    const roleDesc = isCurrentDeviceDownlink ? 'sebagai Downlink dari' : 'sebagai Uplink ke';
    const targetDesc = connection_mode === 'device'
      ? `${roleDesc} port perangkat ID #${target_port_id}`
      : (end_device_info && end_device_info.trim() !== ''
        ? `ke perangkat akhir "${end_device_info.trim()}"`
        : 'memperbarui label port');

    logAudit(req, {
      action: 'UPDATE',
      entityType: 'connection',
      entityId: portId,
      branchId: port.branch_id,
      description: `Menghubungkan ${port.hostname} (${port_name || port.port_name}) ${targetDesc}.`
    });
    res.redirect(`/devices/${deviceId}/visual`);
  } catch (err) {
    res.redirect(`/devices/${deviceId}/visual?error=${encodeURIComponent(err.message)}`);
  }
};

// Putuskan Koneksi Port (POST /ports/:portId/disconnect)
exports.disconnectPort = (req, res) => {
  const { portId } = req.params;
  const port = db.prepare(`
    SELECT dp.*, d.id AS device_id, d.hostname, a.branch_id
    FROM device_ports dp
    JOIN devices d ON dp.device_id = d.id
    JOIN assets a ON d.asset_id = a.id
    WHERE dp.id = ?
  `).get(portId);

  if (!port) return res.redirect('/devices');

  const deviceId = req.params.deviceId || req.body.device_id || port.device_id;

  if (!req.canAccessBranch(port.branch_id)) {
    return res.status(403).render('forbidden', {
      title: '403 Akses Ditolak',
      message: 'Anda tidak memiliki hak akses untuk memutus koneksi pada cabang ini.'
    });
  }

  db.prepare('DELETE FROM connections WHERE source_port_id = ? OR target_port_id = ?').run(portId, portId);

  logAudit(req, {
    action: 'DELETE',
    entityType: 'connection',
    entityId: portId,
    branchId: port.branch_id,
    description: `Memutus koneksi kabel pada ${port.hostname} (${port.port_name}).`
  });

  res.redirect(`/devices/${deviceId}/visual`);
};