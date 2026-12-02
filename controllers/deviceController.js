const db = require('../db');
const { logAudit } = require('../utils/auditLogger');

exports.index = (req, res) => {
  const selectedBranchId = req.selectedBranchId || 'all';
  const branches = req.accessibleBranches || [];

  let deviceQuery = `
    SELECT d.id, d.asset_id, d.hostname, d.ip_address, d.room_location, d.created_at,
      a.branch_id, a.device_type_id, a.brand_id, a.model_id,
      a.asset_code, a.serial_number, a.mac_address,
      a.status AS asset_status,
      a.condition AS asset_condition,
      a.physical_photo, a.sn_photo,
      b.branch_code, b.branch_name,
      dt.type_name, dt.is_switch,
      br.brand_name AS display_brand,
      dm.model_name AS display_model,
      COALESCE(dm.switch_management, 'Managed') AS switch_management,
      COALESCE(dm.is_poe, 0) AS is_poe,
      COALESCE(dm.port_layout, '2_row') AS port_layout,
      COALESCE(dm.faceplate_template, 'rackmount') AS faceplate_template,
      (SELECT COUNT(*) FROM device_ports WHERE device_id = d.id) as total_ports,
      (SELECT COUNT(*) FROM device_ports WHERE device_id = d.id AND port_type = 'RJ45') as rj45_count,
      (SELECT port_capacity FROM device_ports WHERE device_id = d.id AND port_type = 'RJ45' LIMIT 1) as rj45_capacity,
      (SELECT COUNT(*) FROM device_ports WHERE device_id = d.id AND port_type = 'SFP') as sfp_count,
      (SELECT port_capacity FROM device_ports WHERE device_id = d.id AND port_type = 'SFP' LIMIT 1) as sfp_capacity,
      (SELECT COUNT(*) FROM device_ports WHERE device_id = d.id AND port_type = 'SFP+') as sfp_plus_count,
      (SELECT port_capacity FROM device_ports WHERE device_id = d.id AND port_type = 'SFP+' LIMIT 1) as sfp_plus_capacity,
      (SELECT COUNT(*) FROM device_ports WHERE device_id = d.id AND port_type = 'QSFP+') as qsfp_plus_count,
      (SELECT port_capacity FROM device_ports WHERE device_id = d.id AND port_type = 'QSFP+' LIMIT 1) as qsfp_plus_capacity,
      (SELECT COUNT(*) FROM device_ports WHERE device_id = d.id AND port_type = 'QSFP28') as qsfp28_count,
      (SELECT port_capacity FROM device_ports WHERE device_id = d.id AND port_type = 'QSFP28' LIMIT 1) as qsfp28_capacity
    FROM devices d
    JOIN assets a ON d.asset_id = a.id
    JOIN branches b ON a.branch_id = b.id
    JOIN device_types dt ON a.device_type_id = dt.id
    LEFT JOIN brands br ON a.brand_id = br.id
    LEFT JOIN device_models dm ON a.model_id = dm.id
  `;

  let spareQuery = `
    SELECT a.*, b.branch_code, b.branch_name, dt.type_name, dt.is_switch,
      br.brand_name, dm.model_name,
      COALESCE(dm.switch_management, 'Managed') AS model_switch_management,
      COALESCE(dm.is_poe, 0) AS model_is_poe,
      COALESCE(dm.port_layout, '2_row') AS model_port_layout,
      COALESCE(dm.faceplate_template, 'rackmount') AS model_faceplate_template,
      COALESCE(dm.rj45_count, 0) AS model_rj45_count,
      COALESCE(dm.rj45_capacity, '1G') AS model_rj45_capacity,
      COALESCE(dm.sfp_count, 0) AS model_sfp_count,
      COALESCE(dm.sfp_capacity, '1G') AS model_sfp_capacity,
      COALESCE(dm.sfp_plus_count, 0) AS model_sfp_plus_count,
      COALESCE(dm.sfp_plus_capacity, '10G') AS model_sfp_plus_capacity,
      COALESCE(dm.qsfp_plus_count, 0) AS model_qsfp_plus_count,
      COALESCE(dm.qsfp_plus_capacity, '40G') AS model_qsfp_plus_capacity,
      COALESCE(dm.qsfp28_count, 0) AS model_qsfp28_count,
      COALESCE(dm.qsfp28_capacity, '100G') AS model_qsfp28_capacity
    FROM assets a
    JOIN branches b ON a.branch_id = b.id
    JOIN device_types dt ON a.device_type_id = dt.id
    LEFT JOIN brands br ON a.brand_id = br.id
    LEFT JOIN device_models dm ON a.model_id = dm.id
    WHERE a.status = 'spare' AND a.id NOT IN (SELECT asset_id FROM devices)
  `;

  const params = [];
  const spareParams = [];

  if (selectedBranchId === 'none' || branches.length === 0) {
    deviceQuery += ' WHERE 1 = 0';
    spareQuery += ' AND 1 = 0';
  } else if (selectedBranchId !== 'all') {
    deviceQuery += ' WHERE a.branch_id = ?';
    params.push(selectedBranchId);
    spareQuery += ' AND a.branch_id = ?';
    spareParams.push(selectedBranchId);
  } else {
    const placeholders = branches.map(() => '?').join(',');
    deviceQuery += ` WHERE a.branch_id IN (${placeholders})`;
    params.push(...branches.map(b => b.id));
    spareQuery += ` AND a.branch_id IN (${placeholders})`;
    spareParams.push(...branches.map(b => b.id));
  }

  deviceQuery += ' ORDER BY d.id DESC';
  spareQuery += ' ORDER BY a.asset_code ASC';

  const devices = db.prepare(deviceQuery).all(...params);
  const spareAssets = db.prepare(spareQuery).all(...spareParams);

  res.render('devices', {
    title: 'Master Devices',
    activeMenu: 'devices',
    devices,
    spareAssets,
    successMsg: req.query.success || null,
    errorMsg: req.query.error || null
  });
};

exports.store = (req, res) => {
  const { asset_id, hostname, ip_address, room_location } = req.body;

  if (!asset_id) {
    return res.redirect('/devices?error=Silakan+pilih+unit+aset+dari+Master+Assets+terlebih+dahulu');
  }

  const targetAssetId = Number(asset_id);
  const existingAsset = db.prepare(`
    SELECT a.*, dt.is_switch,
      dm.switch_management, dm.is_poe,
      dm.rj45_count, dm.rj45_capacity,
      dm.sfp_count, dm.sfp_capacity,
      dm.sfp_plus_count, dm.sfp_plus_capacity,
      dm.qsfp_plus_count, dm.qsfp_plus_capacity,
      dm.qsfp28_count, dm.qsfp28_capacity
    FROM assets a
    JOIN device_types dt ON a.device_type_id = dt.id
    LEFT JOIN device_models dm ON a.model_id = dm.id
    WHERE a.id = ?
  `).get(targetAssetId);

  if (!existingAsset) {
    return res.redirect('/devices?error=Data+aset+tidak+ditemukan');
  }

  if (existingAsset.status !== 'spare') {
    return res.redirect(`/devices?error=Aset+${encodeURIComponent(existingAsset.asset_code)}+tidak+berstatus+Spare`);
  }

  if (!hostname || String(hostname).trim() === '') {
    return res.redirect('/devices?error=Hostname+perangkat+wajib+diisi');
  }

  if (!req.canAccessBranch(existingAsset.branch_id)) {
    return res.status(403).render('forbidden', {
      title: '403 Akses Ditolak',
      message: 'Anda tidak memiliki hak akses untuk memasang perangkat di cabang tersebut.'
    });
  }

  const cleanHostname = String(hostname).trim();
  const cleanRoom = room_location && String(room_location).trim() !== '' ? String(room_location).trim() : null;
  const isUnmanagedSwitch = existingAsset.is_switch === 1 && existingAsset.switch_management === 'Unmanaged';
  const finalIp = isUnmanagedSwitch ? null : (ip_address && String(ip_address).trim() !== '' ? String(ip_address).trim() : null);

  let newDeviceId;
  const insertTransaction = db.transaction(() => {
    db.prepare(`UPDATE assets SET status = 'use' WHERE id = ?`).run(targetAssetId);

    db.prepare(`
      INSERT INTO asset_movements (
        asset_id, movement_type, from_branch_id, to_branch_id,
        from_location, to_location, moved_by, notes
      ) VALUES (?, 'DEPLOY', ?, ?, 'Gudang / Spare', ?, ?, ?)
    `).run(
      targetAssetId,
      existingAsset.branch_id,
      existingAsset.branch_id,
      cleanRoom || '-',
      req.user.full_name,
      `Dipasang ke jaringan sebagai ${cleanHostname} (${finalIp || 'No IP'})`
    );

    const info = db.prepare(`
      INSERT INTO devices (
        asset_id, hostname, ip_address, room_location
      ) VALUES (?, ?, ?, ?)
    `).run(
      targetAssetId,
      cleanHostname,
      finalIp,
      cleanRoom
    );

    newDeviceId = info.lastInsertRowid;
    const insertPort = db.prepare(`
      INSERT INTO device_ports (device_id, port_number, port_name, port_type, port_capacity)
      VALUES (?, ?, ?, ?, ?)
    `);

    const generateGroup = (count, prefixName, portType, capacity) => {
      const total = parseInt(count, 10) || 0;
      for (let i = 1; i <= total; i++) {
        insertPort.run(newDeviceId, i, `${prefixName} ${i}`, portType, capacity);
      }
    };

    generateGroup(existingAsset.rj45_count, 'Port', 'RJ45', existingAsset.rj45_capacity || '1G');
    generateGroup(existingAsset.sfp_count, 'SFP', 'SFP', existingAsset.sfp_capacity || '1G');
    generateGroup(existingAsset.sfp_plus_count, 'SFP+', 'SFP+', existingAsset.sfp_plus_capacity || '10G');
    generateGroup(existingAsset.qsfp_plus_count, 'QSFP+', 'QSFP+', existingAsset.qsfp_plus_capacity || '40G');
    generateGroup(existingAsset.qsfp28_count, 'QSFP28', 'QSFP28', existingAsset.qsfp28_capacity || '100G');
  });

  insertTransaction();
  logAudit(req, {
    action: 'CREATE',
    entityType: 'device',
    entityId: newDeviceId,
    branchId: existingAsset.branch_id,
    description: `Memasang aset ${existingAsset.asset_code} ke jaringan sebagai "${cleanHostname}".`
  });

  res.redirect('/devices?success=Perangkat+berhasil+dipasang+ke+topologi');
};

exports.update = (req, res) => {
  const deviceId = req.params.id;
  const existingDevice = db.prepare(`
    SELECT d.*, a.branch_id, a.model_id, dt.is_switch, dm.switch_management
    FROM devices d
    JOIN assets a ON d.asset_id = a.id
    JOIN device_types dt ON a.device_type_id = dt.id
    LEFT JOIN device_models dm ON a.model_id = dm.id
    WHERE d.id = ?
  `).get(deviceId);

  if (!existingDevice) {
    return res.redirect('/devices?error=Perangkat+tidak+ditemukan');
  }

  if (!req.canAccessBranch(existingDevice.branch_id)) {
    return res.status(403).render('forbidden', {
      title: '403 Akses Ditolak',
      message: 'Anda tidak memiliki hak akses untuk mengubah perangkat pada cabang tersebut.'
    });
  }

  const { hostname, ip_address, room_location, resync_from_model } = req.body;
  if (!hostname || String(hostname).trim() === '') {
    return res.redirect('/devices?error=Hostname+perangkat+wajib+diisi');
  }

  const cleanHostname = String(hostname).trim();
  const cleanRoom = room_location && String(room_location).trim() !== '' ? String(room_location).trim() : null;
  const isUnmanagedSwitch = existingDevice.is_switch === 1 && existingDevice.switch_management === 'Unmanaged';
  const finalIp = isUnmanagedSwitch ? null : (ip_address && String(ip_address).trim() !== '' ? String(ip_address).trim() : null);

  const updateTransaction = db.transaction(() => {
    db.prepare(`
      UPDATE devices SET
        hostname = ?, ip_address = ?, room_location = ?
      WHERE id = ?
    `).run(
      cleanHostname,
      finalIp,
      cleanRoom,
      deviceId
    );

    const oldRoom = (existingDevice.room_location || '').trim();
    const newRoom = (cleanRoom || '').trim();
    if (oldRoom !== newRoom) {
      db.prepare(`
        INSERT INTO asset_movements (
          asset_id, movement_type, from_branch_id, to_branch_id,
          from_location, to_location, moved_by, notes
        ) VALUES (?, 'PINDAH_RUANG', ?, ?, ?, ?, ?, ?)
      `).run(
        existingDevice.asset_id,
        existingDevice.branch_id,
        existingDevice.branch_id,
        oldRoom || '-',
        newRoom || '-',
        req.user.full_name,
        `Perubahan ruangan penempatan pada perangkat ${cleanHostname}`
      );
    }

    if (resync_from_model === '1' && existingDevice.model_id) {
      const modelSpec = db.prepare('SELECT * FROM device_models WHERE id = ?').get(existingDevice.model_id);
      if (modelSpec) {
        const syncPorts = (portType, prefixName, targetCount, capacity) => {
          const currentPorts = db.prepare(
            'SELECT * FROM device_ports WHERE device_id = ? AND port_type = ? ORDER BY port_number ASC'
          ).all(deviceId, portType);

          if (targetCount > currentPorts.length) {
            const insertPort = db.prepare(
              'INSERT INTO device_ports (device_id, port_number, port_name, port_type, port_capacity) VALUES (?, ?, ?, ?, ?)'
            );
            for (let i = currentPorts.length + 1; i <= targetCount; i++) {
              insertPort.run(deviceId, i, `${prefixName} ${i}`, portType, capacity);
            }
          } else if (targetCount < currentPorts.length) {
            const portsToDelete = currentPorts.slice(targetCount);
            const delStmt = db.prepare('DELETE FROM device_ports WHERE id = ?');
            for (const p of portsToDelete) {
              delStmt.run(p.id);
            }
          }

          db.prepare('UPDATE device_ports SET port_capacity = ? WHERE device_id = ? AND port_type = ?').run(
            capacity, deviceId, portType
          );
        };

        syncPorts('RJ45', 'Port', modelSpec.rj45_count || 0, modelSpec.rj45_capacity || '1G');
        syncPorts('SFP', 'SFP', modelSpec.sfp_count || 0, modelSpec.sfp_capacity || '1G');
        syncPorts('SFP+', 'SFP+', modelSpec.sfp_plus_count || 0, modelSpec.sfp_plus_capacity || '10G');
        syncPorts('QSFP+', 'QSFP+', modelSpec.qsfp_plus_count || 0, modelSpec.qsfp_plus_capacity || '40G');
        syncPorts('QSFP28', 'QSFP28', modelSpec.qsfp28_count || 0, modelSpec.qsfp28_capacity || '100G');
      }
    }
  });

  updateTransaction();
  logAudit(req, {
    action: 'UPDATE',
    entityType: 'device',
    entityId: deviceId,
    branchId: existingDevice.branch_id,
    description: `Memperbarui konfigurasi perangkat "${cleanHostname}" (IP: ${finalIp || '-'}).`
  });

  res.redirect('/devices?success=Konfigurasi+perangkat+berhasil+diperbarui');
};

exports.destroy = (req, res) => {
  const device = db.prepare(`
    SELECT d.id, d.asset_id, d.hostname, d.room_location, a.branch_id
    FROM devices d
    JOIN assets a ON d.asset_id = a.id
    WHERE d.id = ?
  `).get(req.params.id);

  if (!device) return res.redirect('/devices?error=Perangkat+tidak+ditemukan');

  if (!req.canAccessBranch(device.branch_id)) {
    return res.status(403).render('forbidden', {
      title: '403 Akses Ditolak',
      message: 'Anda tidak memiliki hak akses untuk menghapus perangkat di cabang ini.'
    });
  }

  db.transaction(() => {
    db.prepare(`UPDATE assets SET status = 'spare' WHERE id = ?`).run(device.asset_id);
    db.prepare(`
      INSERT INTO asset_movements (
        asset_id, movement_type, from_branch_id, to_branch_id,
        from_location, to_location, moved_by, notes
      ) VALUES (?, 'DISMANTLE', ?, ?, ?, 'Gudang / Spare', ?, ?)
    `).run(
      device.asset_id,
      device.branch_id,
      device.branch_id,
      device.room_location || '-',
      req.user.full_name,
      `Dilepas dari perangkat jaringan (${device.hostname})`
    );

    db.prepare('DELETE FROM devices WHERE id = ?').run(req.params.id);
  })();

  logAudit(req, {
    action: 'DELETE',
    entityType: 'device',
    entityId: device.id,
    branchId: device.branch_id,
    description: `Menghapus perangkat "${device.hostname}" dari jaringan (aset dikembalikan ke status Spare).`
  });

  res.redirect('/devices?success=Perangkat+dibongkar+dari+jaringan+dan+aset+kembali+ke+stok+Spare');
};