import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { HELP_CONTENT_SCHEMA_VERSION } from '../help-content.types';
import { HELP_BUNDLE_PATH, loadHelpBundle } from '../help-bundle';

describe('help-bundle', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'help-bundle-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('exports HELP_BUNDLE_PATH pointing to assets/help-content.json next to help-bundle', () => {
    expect(HELP_BUNDLE_PATH).toMatch(/assets[\\/]help-content\.json$/);
  });

  it('loads and validates a valid HelpContentDocument', () => {
    const file = path.join(tmpDir, 'help-content.json');
    const doc = {
      schemaVersion: HELP_CONTENT_SCHEMA_VERSION,
      generatedFrom: '0.0.1',
      articles: [],
      videos: [],
    };
    fs.writeFileSync(file, JSON.stringify(doc), 'utf8');

    expect(loadHelpBundle(file)).toEqual(doc);
  });

  it('throws when bundle file does not exist', () => {
    expect(() => loadHelpBundle(path.join(tmpDir, 'missing.json'))).toThrow(
      /Không tìm thấy file bundle/,
    );
  });

  it('throws when schemaVersion mismatches', () => {
    const file = path.join(tmpDir, 'bad-version.json');
    fs.writeFileSync(
      file,
      JSON.stringify({
        schemaVersion: 99,
        generatedFrom: '0.0.1',
        articles: [],
        videos: [],
      }),
      'utf8',
    );
    expect(() => loadHelpBundle(file)).toThrow(/schemaVersion/);
  });
});
