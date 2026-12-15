// v0.45.0: uninstalling ToolBox never deletes the user's data (the old Coffre's
// copies are kept there, ADR 0069). The installer's setting, and the Windows CI step that
// really installs, writes a marker, uninstalls and checks it (scripts/uninstall-keeps-data.ps1).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

describe('désinstallation : les données restent', () => {
  it('l’installateur ne supprime pas le dossier de données', () => {
    expect(read('electron-builder.yml')).toMatch(/^\s*deleteAppDataOnUninstall:\s*false\s*$/m);
  });

  it('la CI Windows installe, désinstalle et vérifie un fichier des données', () => {
    const workflow = read('.github/workflows/build-windows.yml');
    expect(workflow).toContain('scripts/uninstall-keeps-data.ps1');
    const script = read('scripts/uninstall-keeps-data.ps1');
    expect(script).toContain("'Test-desinstallation\\marqueur-desinstallation.txt'");
    expect(script).toMatch(/ÉCHEC : la désinstallation a effacé les données/);
  });

  it('v0.54.0 : l’installation retire l’ancien « Ranger dans ToolBox », rien d’autre', () => {
    const nsh = read('resources/build/installer.nsh');
    expect(nsh).not.toContain('WriteRegStr');
    expect(nsh).not.toContain('CreateShortCut');
    expect(nsh).toMatch(/!macro customInstall\s+!insertmacro toolboxRemoveShellMenu/);
    expect(read('scripts/uninstall-keeps-data.ps1')).toContain(
      'ÉCHEC : ancien clic droit resté après installation',
    );
  });
});
