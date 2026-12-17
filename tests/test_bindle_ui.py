"""绑定包预览只列出本次条目所属的报账人。"""
import json

import pytest

from tests.frontend_helper import run_node_script


@pytest.mark.parametrize('payload, expected', [
    ({'profiles': [
        {'id': 'current', 'name': '当前报账人', 'reviewer': '审核甲'},
        {'id': 'other', 'name': '另一报账人', 'reviewer': '审核乙'},
        {'id': 'history-only', 'name': '历史修改人', 'reviewer': '审核丙'},
    ], 'entries': [{'profile_id': 'current'}, {'profile_id': 'other'}, {'profile_id': 'other'}]},
     [('current', '当前报账人', '审核甲'), ('other', '另一报账人', '审核乙')]),
    ({'entries': [{'profile_id': 'legacy', 'profile_name': '旧包报账人', 'reviewer': '旧包审核人'}, {}]},
     [('legacy', '旧包报账人', '旧包审核人'), ('__fallback__', '本机报账人', '本机审核人')]),
    ({'profiles': [{'id': 'history-only', 'name': '历史修改人'}], 'entries': []}, []),
])
def test_profile_choices_follow_actual_entries(payload, expected):
    script = r"""
const path = require('node:path');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);
const ctx = createTsSandbox();
ctx.loadTsFile(path.join(FRONTEND_SRC, 'bindle-ui.ts'));
const profiles = ctx.run(`BindlePreview.profiles(${process.argv[2]}, {name:'本机报账人', reviewer:'本机审核人'})`);
console.log(JSON.stringify(profiles.map(p=>[p.sourceId,p.name,p.reviewer])));
"""
    result = run_node_script(script, json.dumps(payload))
    assert json.loads(result.stdout) == [list(profile) for profile in expected]


def test_bindle_ui_conflict_helpers_and_batch_review_reasons():
    script = r"""
const path = require('node:path');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);
const ctx = createTsSandbox();
ctx.loadTsFile(path.join(FRONTEND_SRC, 'bindle-ui.ts'));
const out = ctx.run(`(() => {
  const preview = BindlePreview;
  const batch = BindleBatch;
  const entry = {
    import_action: 'conflict',
    merge_preview: {
      has_conflicts: true,
      has_changes: true,
      archived: true,
      items: [
        { key: 'att:payment_screenshot', kind: 'attachment_group', status: 'conflict', default_choice: 'keep_local',
          choices: [{value: 'keep_local', label: '保留本机'}, {value: 'replace', label: '替换'}, {value: 'merge', label: '合并'}] },
        { key: 'field:paid_amount', kind: 'field', status: 'conflict', default_choice: 'keep_local', local_value: '50', incoming_value: '43.20',
          choices: [{value: 'keep_local', label: '保留本机'}, {value: 'use_incoming', label: '采用包内'}] },
      ],
    },
  };
  const defaults = preview.defaultDecisions(entry);
  const incomingAtt = preview.incomingChoiceFor(entry.merge_preview.items[0]);
  const incomingField = preview.incomingChoiceFor(entry.merge_preview.items[1]);
  const stats = preview.summarizeDecisions(entry, {
    'att:payment_screenshot': incomingAtt,
    'field:paid_amount': incomingField,
  });
  const insp = { verified: true, entries: [entry], profiles: [] };
  const reasons = batch.reviewReasons(insp);
  const summary = batch.summarize(insp);
  return {
    isExisting: preview.isExisting(entry),
    label: preview.actionLabel(entry),
    defaults,
    incomingAtt,
    incomingField,
    stats,
    reasons,
    summary,
  };
})()`);
console.log(JSON.stringify(out));
"""
    result = run_node_script(script)
    data = json.loads(result.stdout)
    assert data['isExisting'] is True
    assert data['label'] == '已有·待确认'
    assert data['defaults'] == {'att:payment_screenshot': 'keep_local', 'field:paid_amount': 'keep_local'}
    assert data['incomingAtt'] == 'replace'
    assert data['incomingField'] == 'use_incoming'
    assert data['stats'] == {'addCount': 0, 'replaceCount': 1, 'updateCount': 1, 'keepCount': 0, 'remainingConflicts': 0}
    assert any('不同' in r for r in data['reasons'])
    assert any('已归档' in r for r in data['reasons'])
    assert data['summary']['conflictCount'] == 1
    assert data['summary']['allUnchanged'] is False


def test_recognition_summary_distinguishes_newer_and_unknown_results():
    script = r"""
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);
const ctx = createTsSandbox({ assert });
ctx.loadTsFile(path.join(FRONTEND_SRC, 'bindle-ui.ts'));
ctx.run(`(() => {
  const preview = BindlePreview;
  const entries = ['older', 'newer', 'newer', 'unknown', 'changed', 'current', 'missing']
    .map(invoice_recognition_state => ({invoice_recognition_state}));
  assert.equal(preview.recognitionSummary(entries),
    '1 张可用本机方法重新识别；2 张来自更新的识别方法；1 张的材料或识别设置已变化');
  assert.equal(preview.recognitionSummary([{invoice_recognition_state: 'unknown'}]), '');
  assert.equal(preview.recognitionSummary([{invoice_recognition_state: 'current'}]), '');
  assert.equal(preview.recognitionLabel(entries[3]), '');
  assert.equal(preview.recognitionLabel(entries[5]), '');
  assert.equal(preview.recognitionLabel(entries[6]), '');
})()`);
"""
    result = run_node_script(script, timeout=10, check=False)
    assert result.returncode == 0, result.stderr
