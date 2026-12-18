/**
 * Google Apps Script Web App untuk aplikasi Malahotspot:
 * 1. Sinkronisasi satu arah (Cloud SQL -> Google Sheets) mode retentif via kolom 'id'.
 * 2. Penyimpanan foto ke Google Drive (15 GB gratis) pada folder 'Malahotspot Foto'
 *    atau folder khusus yang diisi di Script Property `DRIVE_FOLDER_ID` (opsional).
 *
 * Cara pasang:
 * 1. Buka Google Sheet tujuan -> Ekstensi -> Apps Script.
 * 2. Tempel seluruh kode ini, lalu isi Script Property `SYNC_TOKEN` (Setelan Proyek -> Properti Skrip).
 *    Opsional: isi `DRIVE_FOLDER_ID` jika ingin menyimpan foto ke ID folder Drive tertentu.
 * 3. Deploy -> New deployment -> Web app -> Execute as: Me -> Who has access: Anyone.
 *    (Saat otorisasi pertama kali, izinkan akses Google Sheets dan Google Drive.)
 * 4. Salin Web App URL (/exec) dan Token ke halaman Pengaturan Admin Malahotspot.
 */
function getOrCreateFolder_(parent, name) {
  var iter = parent.getFoldersByName(name);
  if (iter.hasNext()) return iter.next();
  return parent.createFolder(name);
}

function getMediaRootFolder_() {
  var customFolderId = PropertiesService.getScriptProperties().getProperty('DRIVE_FOLDER_ID') || '';
  if (customFolderId) {
    return DriveApp.getFolderById(customFolderId.trim());
  }
  return getOrCreateFolder_(DriveApp.getRootFolder(), 'Malahotspot Foto');
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    var payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var expectedToken = PropertiesService.getScriptProperties().getProperty('SYNC_TOKEN') || '';
    var incomingToken = payload.token || '';
    if (!expectedToken || incomingToken !== expectedToken) {
      return jsonOut_({ ok: false, error: 'Unauthorized' });
    }

    var action = String(payload.action || '');

    if (action === 'testDrive') {
      var root = getMediaRootFolder_();
      return jsonOut_({
        ok: true,
        driveOk: true,
        message: 'Koneksi Google Drive aktif (Folder: ' + root.getName() + ').',
      });
    }

    if (action === 'uploadMedia') {
      var allowedFolders = {
        pelanggan: true,
        perbaikan: true,
        inventaris_perangkat: true,
        komentar: true,
        pesan: true,
        pengumuman: true,
        branding: true,
      };
      var folderName = String(payload.folder || 'lainnya').trim();
      if (!allowedFolders[folderName]) folderName = 'lainnya';
      var rootFolder = getMediaRootFolder_();
      var subFolder = getOrCreateFolder_(rootFolder, folderName);
      var bytes = Utilities.base64Decode(String(payload.dataBase64 || ''));
      var mimeType = String(payload.mimeType || 'image/webp');
      var fileName = String(payload.fileName || 'foto.webp').replace(/[^a-zA-Z0-9._-]/g, '_');
      var blob = Utilities.newBlob(bytes, mimeType, fileName);
      var created = subFolder.createFile(blob);
      return jsonOut_({ ok: true, fileId: created.getId() });
    }

    if (action === 'getMedia') {
      var getFileId = String(payload.fileId || '').trim();
      if (!getFileId) return jsonOut_({ ok: false, error: 'Missing fileId' });
      var targetFile = DriveApp.getFileById(getFileId);
      if (targetFile.isTrashed()) return jsonOut_({ ok: false, error: 'File trashed' });
      var blobData = targetFile.getBlob();
      return jsonOut_({
        ok: true,
        mimeType: blobData.getContentType() || 'image/webp',
        dataBase64: Utilities.base64Encode(blobData.getBytes()),
      });
    }

    if (action === 'deleteMedia') {
      var delFileId = String(payload.fileId || '').trim();
      if (delFileId) {
        DriveApp.getFileById(delFileId).setTrashed(true);
      }
      return jsonOut_({ ok: true });
    }

    if (payload.testOnly) {
      return jsonOut_({ ok: true, message: 'Koneksi Apps Script aktif.' });
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var modules = payload.modules || [];
    if (!modules.length) {
      return jsonOut_({ ok: true, status: 'skipped' });
    }

    modules.forEach(function (mod) {
      var sheetName = String(mod.nama || mod.koleksi).slice(0, 99);
      var sheet = ss.getSheetByName(sheetName);
      if (!sheet) {
        sheet = ss.insertSheet(sheetName);
      }
      var headers = mod.headers || [];
      var rows = mod.rows || [];
      if (!headers.length) return;

      var existingLastRow = sheet.getLastRow();
      var existingLastCol = sheet.getLastColumn();
      var currentHeaders = existingLastRow >= 1 && existingLastCol >= 1
        ? sheet.getRange(1, 1, 1, existingLastCol).getValues()[0]
        : [];

      // Pertahankan kolom tambahan buatan user di sebelah kanan header modul
      for (var c = 0; c < headers.length; c++) {
        if (currentHeaders[c] !== headers[c]) {
          sheet.getRange(1, c + 1).setValue(headers[c]);
        }
      }

      var idColIdx = headers.indexOf('id');
      if (idColIdx === -1) return;

      var idMap = {};
      if (existingLastRow > 1) {
        var idValues = sheet.getRange(2, idColIdx + 1, existingLastRow - 1, 1).getValues();
        for (var r = 0; r < idValues.length; r++) {
          var existingId = String(idValues[r][0] || '').trim();
          if (existingId) {
            idMap[existingId] = r + 2;
          }
        }
      }

      rows.forEach(function (row) {
        var rowId = String(row[idColIdx] || '').trim();
        if (!rowId) return;
        if (idMap[rowId]) {
          sheet.getRange(idMap[rowId], 1, 1, headers.length).setValues([row]);
        } else {
          sheet.appendRow(row);
        }
      });
    });

    return jsonOut_({ ok: true, synced: modules.length });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err) });
  }
}
