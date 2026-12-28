'use strict';

const path = require('path');
const { rcedit } = require('rcedit');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const exePath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  const iconPath = path.resolve(__dirname, '..', 'build', 'icon.ico');
  console.log(`Embedding TV icon into ${exePath} ...`);
  await rcedit(exePath, {
    icon: iconPath,
    'version-string': {
      ProductName: 'TDT Play',
      FileDescription: 'TDT Play — Televisión y Radio en directo',
      CompanyName: 'Pablo.L',
      LegalCopyright: 'Developed by Pablo.L'
    }
  });
  console.log('Embedded TV icon successfully.');
};
