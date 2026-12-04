/**
 * Google Apps Script Web App untuk menerima sinkronisasi satu arah (Firestore -> Google Sheets)
 * dari aplikasi Malahotspot dengan mode retentif (baris lama dipertahankan, cocokkan via kolom 'id').
 *
 * Cara pasang:
 * 1. Buka Google Sheet tujuan -> Ekstensi -> Apps Script.
 * 2. Tempel kode ini, isi SCRIPT_PROPERTY `SYNC_TOKEN` (File -> Project Properties -> Script Properties).
 * 3. Deploy -> New deployment -> Web app -> Execute as: Me -> Who has access: Anyone.
 * 4. Salin Web App URL dan Token ke halaman Pengaturan Malahotspot atau Secret Functions.
 */
function doPost(e) {
  try {
    var payload = JSON.parse(e.postData.contents || '{}');
    var expectedToken = PropertiesService.getScriptProperties().getProperty('SYNC_TOKEN') || '';
    var incomingToken = payload.token || '';
    if (!expectedToken || incomingToken !== expectedToken) {
      return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'Unauthorized' }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    if (payload.testOnly) {
      return ContentService.createTextOutput(JSON.stringify({ ok: true, message: 'Koneksi Apps Script aktif.' }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var modules = payload.modules || [];
    if (!modules.length) {
      return ContentService.createTextOutput(JSON.stringify({ ok: true, status: 'skipped' }))
        .setMimeType(ContentService.MimeType.JSON);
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

    return ContentService.createTextOutput(JSON.stringify({ ok: true, synced: modules.length }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
