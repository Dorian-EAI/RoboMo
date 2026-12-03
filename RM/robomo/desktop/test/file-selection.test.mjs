import assert from 'node:assert/strict';
import test from 'node:test';
import { sanitizeDownloadFilename, selectProjectFiles } from '../file-selection.mjs';

test('project selection requires exactly one JSON and keeps project first', () => {
  const selected = selectProjectFiles(['/tmp/model.stl', '/tmp/demo.robomo.json', '/tmp/model.glb']);
  assert.equal(selected.project, '/tmp/demo.robomo.json');
  assert.deepEqual(selected.ordered, ['/tmp/demo.robomo.json', '/tmp/model.stl', '/tmp/model.glb']);
  assert.throws(() => selectProjectFiles(['/tmp/model.stl']), /请选择/);
  assert.throws(() => selectProjectFiles(['/tmp/a.json', '/tmp/b.json']), /请选择/);
  assert.throws(() => selectProjectFiles(['/tmp/a.json', '/tmp/x.urdf']), /不支持/);
});

test('mesh names are checked case-insensitively and duplicate paths collapse', () => {
  assert.throws(() => selectProjectFiles(['/tmp/a.json', '/tmp/x/model.stl', '/tmp/y/model.STL']), /文件名重复/);
  assert.equal(selectProjectFiles(['/tmp/a.json', '/tmp/a.json']).ordered.length, 1);
});

test('download filenames cannot escape the selected directory', () => {
  assert.equal(sanitizeDownloadFilename('../../unsafe.mp4'), 'unsafe.mp4');
  assert.equal(sanitizeDownloadFilename('bad:name?.json'), 'bad_name_.json');
  assert.equal(sanitizeDownloadFilename(''), 'robomo-export');
});
