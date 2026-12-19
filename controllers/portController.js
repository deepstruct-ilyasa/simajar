const db = require('../db');
const { logAudit } = require('../utils/auditLogger');

function sanitizeText(val, maxLen = 150) {
  if (val === undefined || val === null) return null;
  const trimmed = String(val).trim();
  return trimmed === '' ? null : trimmed.slice(0, maxLen);
}

// Tampilkan halaman visual Faceplate & Port sebuah device
exports.showVisual = (req, res) => {
  const deviceId = Number(req.params.id);
  if (!Number.isInteger(deviceId) || deviceId <= 0) {
    return res.redirect('/devices');
  }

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

  // 1x query dengan LEFT JOIN langsung ke peer port & peer device (menghilangkan N+1 query)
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
      END AS link_role,
      peer_dp.port_name AS joined_peer_port_name,
      peer_dp.port_type AS joined_peer_port_type,
      peer_d.id AS joined_peer_device_id,
      peer_d.hostname AS joined_peer_hostname,
      peer_b.branch_code AS joined_peer_branch_code
    FROM device_ports dp
    LEFT JOIN connections c ON (c.source_port_id = dp.id OR c.target_port_id = dp.id)
    LEFT JOIN device_ports peer_dp
      ON peer_dp.id = CASE
        WHEN c.source_port_id = dp.id THEN c.target_port_id
        WHEN c.target_port_id = dp.id THEN c.source_port_id
        ELSE NULL
      END
    LEFT JOIN devices peer_d ON peer_dp.device_id = peer_d.id
    LEFT JOIN assets peer_a ON peer_d.asset_id = peer_a.id
    LEFT JOIN branches peer_b ON peer_a.branch_id = peer_b.id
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
    const {
      joined_peer_port_name,
      joined_peer_port_type,
      joined_peer_device_id,
      joined_peer_hostname,
      joined_peer_branch_code,
      ...basePort
    } = p;

    const peer = p.peer_port_id && joined_peer_device_id
      ? {
          port_name: joined_peer_port_name,
          port_type: joined_peer_port_type,
          device_id: joined_peer_device_id,
          hostname: joined_peer_hostname,
          branch_code: joined_peer_branch_code
        }
      : null;

    return {
      ...basePort,
      peer,
      peer_device_id: peer ? peer.device_id : null,
      peer_device_hostname: peer ? peer.hostname : null,
      peer_port_name: peer ? peer.port_name : null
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
  const deviceId = Number(req.params.deviceId);
  if (!Number.isInteger(deviceId) || deviceId <= 0) {
    return res.status(400).json([]);
  }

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

  // Menggunakan LEFT JOIN IS NULL agar memaksimalkan index UNIQUE pada source_port_id & target_port_id
  const ports = db.prepare(`
    SELECT dp.id, dp.port_number, dp.port_name, dp.port_type, dp.port_capacity
    FROM device_ports dp
    LEFT JOIN connections c_src ON c_src.source_port_id = dp.id
    LEFT JOIN connections c_tgt ON c_tgt.target_port_id = dp.id
    WHERE dp.device_id = ?
      AND c_src.id IS NULL
      AND c_tgt.id IS NULL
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
  const portId = Number(req.params.portId);
  if (!Number.isInteger(portId) || portId <= 0) {
    return res.redirect('/devices');
  }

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

  const cleanPortName = sanitizeText(port_name, 60);
  const cleanEndDevice = sanitizeText(end_device_info, 150);
  const cleanCableType = sanitizeText(cable_type, 50) || 'UTP Cat6';
  const cleanLinkSpeed = sanitizeText(link_speed, 20) || '1G';
  const cleanVlan = sanitizeText(vlan_info, 120);
  const cleanNotes = sanitizeText(notes, 300);
  const isCurrentDeviceDownlink = link_role === 'downlink';
  const targetPortIdNum = target_port_id ? Number(target_port_id) : null;

  const tx = db.transaction(() => {
    if (cleanPortName) {
      db.prepare('UPDATE device_ports SET port_name = ? WHERE id = ?').run(cleanPortName, portId);
    }

    if (connection_mode === 'device' && targetPortIdNum) {
      if (targetPortIdNum === portId) {
        throw new Error('Port tidak dapat dihubungkan ke dirinya sendiri.');
      }

      const targetPort = db.prepare(`
        SELECT dp.id, dp.port_name, dp.port_type, d.id AS device_id, d.hostname, a.branch_id
        FROM device_ports dp
        JOIN devices d ON dp.device_id = d.id
        JOIN assets a ON d.asset_id = a.id
        WHERE dp.id = ?
      `).get(targetPortIdNum);

      if (!targetPort || !req.canAccessBranch(targetPort.branch_id)) {
        throw new Error('Port tujuan tidak valid atau berada di luar hak akses cabang Anda.');
      }

      if (targetPort.device_id === port.device_id) {
        throw new Error('Port tujuan harus berada pada perangkat yang berbeda.');
      }

      // Cek race condition: pastikan targetPort tidak sedang terpakai oleh koneksi lain (selain koneksi existing milik portId)
      const occupiedByOther = db.prepare(`
        SELECT c.id,
          CASE
            WHEN c.source_port_id = ? THEN peer_t.hostname
            ELSE peer_s.hostname
          END AS other_hostname,
          CASE
            WHEN c.source_port_id = ? THEN dp_t.port_name
            ELSE dp_s.port_name
          END AS other_port_name
        FROM connections c
        LEFT JOIN device_ports dp_s ON c.source_port_id = dp_s.id
        LEFT JOIN devices peer_s ON dp_s.device_id = peer_s.id
        LEFT JOIN device_ports dp_t ON c.target_port_id = dp_t.id
        LEFT JOIN devices peer_t ON dp_t.device_id = peer_t.id
        WHERE (c.source_port_id = ? OR c.target_port_id = ?)
          AND COALESCE(c.source_port_id, 0) != ?
          AND COALESCE(c.target_port_id, 0) != ?
      `).get(targetPortIdNum, targetPortIdNum, targetPortIdNum, targetPortIdNum, portId, portId);

      if (occupiedByOther) {
        const peerDesc = occupiedByOther.other_hostname
          ? ` (${occupiedByOther.other_hostname} - ${occupiedByOther.other_port_name})`
          : '';
        throw new Error(`Port ${targetPort.hostname} [${targetPort.port_name}] sudah terpakai${peerDesc}. Silakan pilih port kosong lainnya.`);
      }

      // Hapus koneksi lama milik portId & targetPortIdNum (jika edit koneksi yang sama)
      db.prepare('DELETE FROM connections WHERE source_port_id = ? OR target_port_id = ?').run(portId, portId);
      db.prepare('DELETE FROM connections WHERE source_port_id = ? OR target_port_id = ?').run(targetPortIdNum, targetPortIdNum);

      // source_port_id selalu menyimpan sisi Uplink (Atas), target_port_id menyimpan sisi Downlink (Bawah)
      const uplinkPortId = isCurrentDeviceDownlink ? targetPortIdNum : portId;
      const downlinkPortId = isCurrentDeviceDownlink ? portId : targetPortIdNum;

      db.prepare(`
        INSERT INTO connections (source_port_id, target_port_id, end_device_info, cable_type, link_speed, vlan_info, notes)
        VALUES (?, ?, NULL, ?, ?, ?, ?)
      `).run(uplinkPortId, downlinkPortId, cleanCableType, cleanLinkSpeed, cleanVlan, cleanNotes);
    } else if (connection_mode === 'end_device' && cleanEndDevice) {
      db.prepare('DELETE FROM connections WHERE source_port_id = ? OR target_port_id = ?').run(portId, portId);

      db.prepare(`
        INSERT INTO connections (source_port_id, target_port_id, end_device_info, cable_type, link_speed, vlan_info, notes)
        VALUES (?, NULL, ?, ?, ?, ?, ?)
      `).run(portId, cleanEndDevice, cleanCableType, cleanLinkSpeed, cleanVlan, cleanNotes);
    } else {
      db.prepare('DELETE FROM connections WHERE source_port_id = ? OR target_port_id = ?').run(portId, portId);
    }
  });

  try {
    tx();
    const roleDesc = isCurrentDeviceDownlink ? 'sebagai Downlink dari' : 'sebagai Uplink ke';
    const targetDesc = connection_mode === 'device' && targetPortIdNum
      ? `${roleDesc} port perangkat ID #${targetPortIdNum}`
      : (cleanEndDevice
        ? `ke perangkat akhir "${cleanEndDevice}"`
        : 'memperbarui label port');

    logAudit(req, {
      action: 'UPDATE',
      entityType: 'connection',
      entityId: portId,
      branchId: port.branch_id,
      description: `Menghubungkan ${port.hostname} (${cleanPortName || port.port_name}) ${targetDesc}.`
    });
    res.redirect(`/devices/${deviceId}/visual`);
  } catch (err) {
    res.redirect(`/devices/${deviceId}/visual?error=${encodeURIComponent(err.message)}`);
  }
};

// Putuskan Koneksi Port (POST /ports/:portId/disconnect)
exports.disconnectPort = (req, res) => {
  const portId = Number(req.params.portId);
  if (!Number.isInteger(portId) || portId <= 0) {
    return res.redirect('/devices');
  }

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