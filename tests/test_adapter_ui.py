"""Real frontend source integration without browser automation or synthetic pages."""
import re
from pathlib import Path

from tidoc.api import Api
from tests.frontend_helper import FRONTEND_SRC, WEB_DIR, read_styles_source, run_node_script

ROOT=Path(__file__).resolve().parents[1]
WEB=WEB_DIR


def test_registered_bridge_methods_are_actually_exposed_to_pywebview():
    import json
    script = r"""
const path = require('node:path');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);
const called = [];
const bridge = new Proxy({}, {get: (_, name) => async () => {
  called.push(String(name)); return {ok: true, data: null};
}});
const ctx = createTsSandbox({window: {pywebview: {api: bridge}}});
ctx.loadTsFile(path.join(FRONTEND_SRC, 'api.ts'));
(async () => {
  const api = ctx.run('Api');
  for (const [name, method] of Object.entries(api)) {
    if (name !== 'ready') await method({}, [], {}, []);
  }
  console.log(JSON.stringify(called));
})().catch(e => {console.error(e); process.exitCode = 1;});
"""
    result = run_node_script(script)
    calls = set(json.loads(result.stdout))
    exposed = set(dir(Api.__new__(Api)))
    assert calls <= exposed, sorted(calls - exposed)
    assert {'list_schemes', 'check_updates', 'invoice_verification_info', 'fetch_invoice_by_qr'} <= calls
    assert not {'db', 'profiles', 'adapters', 'data_root', 'bind_window'} & exposed


def test_hidden_rows_are_hidden_and_help_text_is_not_a_callout_box():
    import json

    css = read_styles_source()
    # .form-row 自带 display:flex，会盖过 hidden 属性；条件字段和账户类型联动都靠 hidden。
    assert '.form-row[hidden]' in css

    script = r"""
const path = require('node:path');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);
const ctx = createTsSandbox();
ctx.loadTsFile(path.join(FRONTEND_SRC, 'schema-form.ts'));
const SchemaForm = ctx.run('SchemaForm');
const { document } = ctx.sandbox;

const form = SchemaForm.create({
  fields: [
    { id: 'reason', label: '事由', type: 'text', required_at: ['export'], help: '填写报销用途' },
    { id: 'cond', label: '条件项', type: 'text', visible: false, visible_when: { field: 'reason' } },
    { id: 'secret', label: '隐藏项', type: 'text', presentation: 'hidden' },
    { id: 'amount', label: '金额', type: 'money', presentation: 'advanced' },
    { id: 'flag', label: '是否加急', type: 'boolean' },
    { id: 'tags', label: '标签', type: 'multiselect', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] },
  ],
  values: { reason: '出差', tags: ['a'] },
});

document.body.append(form.root);
const rows = [...form.root.querySelectorAll('.form-row')];
const condHiddenInitially = rows[1].hidden;
const helpNodes = [...form.root.querySelectorAll('small.field-help')];
const hintNodes = [...form.root.querySelectorAll('.hint')];
const advanced = form.root.querySelector('details.schema-advanced');
const initialValues = form.values();

(async () => {
  form.refreshVisibility({
    fields: [
      { id: 'reason', label: '事由', type: 'text', visible: true },
      { id: 'cond', label: '条件项', type: 'text', visible: true },
      { id: 'amount', label: '金额', type: 'money', visible: true },
    ],
  });
  const condInput = rows[1].querySelector('input');
  condInput.value = '补充';
  condInput.dispatchEvent(new ctx.sandbox.Event('input', { bubbles: true }));
  const afterUnhideValues = form.values();

  const amountInput = advanced.querySelector('input');
  amountInput.value = 'not-a-number';
  amountInput.dispatchEvent(new ctx.sandbox.Event('blur'));
  await ctx.sandbox.Vue.nextTick();
  const blurError = advanced.querySelector('.field-error').textContent;
  const blurInvalid = amountInput.getAttribute('aria-invalid');

  form.errors({
    message: '校验失败',
    diagnostics: [{ target: 'entry.amount', message: '金额必须为数字' }],
  });
  const summaryLink = form.root.querySelector('.schema-errors a');
  summaryLink.click();
  await ctx.sandbox.Vue.nextTick();
  await ctx.sandbox.Vue.nextTick();

  console.log(JSON.stringify({
    rowCount: rows.length,
    condHiddenInitially,
    helpText: helpNodes[0].textContent,
    hintCount: hintNodes.length,
    advancedContainsAmount: Boolean(advanced && advanced.textContent.includes('金额')),
    initialValues,
    afterUnhideValues,
    blurError,
    blurInvalid,
    summaryText: form.root.querySelector('.schema-errors p')?.textContent || '',
    diagnosticError: advanced.querySelector('.field-error').textContent,
    advancedOpenedOnClick: advanced.open,
    focusedAfterClick: document.activeElement === amountInput,
  }));
})().catch((e) => { console.error(e); process.exitCode = 1; });
"""
    out = json.loads(run_node_script(script).stdout)
    assert out['rowCount'] == 5
    assert out['condHiddenInitially'] is True
    assert out['helpText'] == '填写报销用途'
    assert out['hintCount'] == 0
    assert out['advancedContainsAmount'] is True
    assert out['initialValues'] == {'reason': '出差', 'amount': None, 'flag': None, 'tags': ['a']}
    assert out['afterUnhideValues']['cond'] == '补充'
    assert out['blurError'] == '请填写有效数字。'
    assert out['blurInvalid'] == 'true'
    assert out['summaryText'] == '校验失败'
    assert out['diagnosticError'] == '金额必须为数字'
    assert out['advancedOpenedOnClick'] is True
    assert out['focusedAfterClick'] is True


def test_scheme_details_reports_package_baseline_apart_from_local_overrides(api):
    scheme=api.scheme_details()['data']
    baseline=scheme['settings_baseline']
    # 默认输出的包默认值来自 scheme.default_outputs，而不是注册表里的空列表。
    assert baseline['print.default_outputs']==scheme['definition']['scheme']['default_outputs']
    api.update_scheme_settings(scheme['id'],scheme['current_revision_id'],{'print.numbering':False})
    changed=api.scheme_details(scheme['id'])['data']
    assert changed['definition']['effective_settings']['print.numbering'] is False
    assert changed['settings_baseline']['print.numbering'] is True


def test_javascript_parses_in_node_if_available():
    script=r"""
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {FRONTEND_SRC,transpileAndStripModule,compileVueSfc}=require(process.argv[1]);
const walk=(dir)=>{
  for(const ent of fs.readdirSync(dir,{withFileTypes:true})){
    const full=path.join(dir,ent.name);
    if(ent.isDirectory()){walk(full);continue;}
    if(ent.name.endsWith('.d.ts'))continue;
    if(ent.name.endsWith('.ts')){
      const {code}=transpileAndStripModule(fs.readFileSync(full,'utf8'),full);
      new vm.Script(code,{filename:full});
    }else if(ent.name.endsWith('.vue')){
      const {code}=compileVueSfc(full);
      new vm.Script(code,{filename:full});
    }
  }
};
walk(FRONTEND_SRC);
"""
    run_node_script(script)
    bundle=WEB/'dist/tidoc.js'
    if bundle.is_file():
        import shutil,subprocess
        subprocess.run([shutil.which('node'),'--check',str(bundle)],check=True,capture_output=True)


def test_list_entries_expose_role_counts_for_custom_material_cards(api):
    profile=api.profiles.create('Role','')
    entry_id=api.entries.create(profile['id'])
    api.db.conn.execute("INSERT INTO attachments(id,entry_id,type,original_name,stored_path,sha256,role_id,added_at) "
                        "VALUES('a1',?,'invoice_pdf','a.pdf','a.pdf','h1','invoice','now')",(entry_id,))
    api.db.conn.commit()
    listed={e['id']:e for e in api.entries.list()}[entry_id]
    assert listed['role_counts']=={'invoice':1}
    assert '_role_counts' not in listed


def test_tooltips_stay_above_dropdown_menus_and_option_tips_only_show_when_truncated():
    css=read_styles_source()
    z=lambda selector:int(re.search(re.escape(selector)+r'\s*\{[^}]*?z-index:\s*(\d+)',css).group(1))
    assert z('.fast-tooltip')>z('.select-menu')>z('.entry-context-menu')
    controller=(FRONTEND_SRC/'select/controller.ts').read_text('utf-8')
    assert 'SELECT_MENU_Z = 400' in controller and z('.select-menu')==400
    menu=(FRONTEND_SRC/'select/SelectMenu.vue').read_text('utf-8')
    assert 'title=' not in menu and ':data-tooltip-overflow="option.label"' in menu
    app=(FRONTEND_SRC/'workspace/startup.ts').read_text('utf-8')
    tooltips=app.split('function setupFastTooltips()',1)[1].split('let autoUpdateCheckTimer',1)[0]
    # 展开下拉或右键菜单时只显示菜单内的提示；提示放在列表侧边；点击或按键后立即收起。
    for needle in ("'.select-menu:not([hidden]), .entry-context-menu'","target.closest('.select-menu, .entry-context-menu')","addEventListener('pointerdown', hide, true)","addEventListener('keydown', hide, true)"):
        assert needle in tooltips,needle


def test_entries_expose_their_own_verification_setting(api):
    profile=api.profiles.create('Verify','')
    entry_id=api.entries.create(profile['id'])
    assert api.entries.get(entry_id)['verification_visible'] is True
    assert {e['id']:e for e in api.entries.list()}[entry_id]['verification_visible'] is True


def test_payee_and_pdf_options_follow_what_the_scheme_actually_does():
    """收款、材料 PDF、默认抬头相关的入口和设置，只在方案真的有对应功能时出现（用真实的前端源码和内置方案执行）。"""
    import json

    def definition(package, effective=None):
        base=ROOT/'tidoc/builtin_adapters'/package
        return {'outputs':json.loads((base/'outputs.json').read_text('utf-8'))['outputs'],
                'scheme':json.loads((base/'scheme.json').read_text('utf-8')),
                'effective_settings':effective or {}}

    cases={'bitfsae':definition('org.bitfsae.reimbursement'),
           'bitfsae_by_claimant':definition('org.bitfsae.reimbursement',{'print.payee_mode':'by_claimant'}),
           'generic':definition('org.tidoc.generic')}
    script=r"""
const path=require('node:path');
const {createTsSandbox,FRONTEND_SRC}=require(process.argv[1]);
const ctx=createTsSandbox();
ctx.loadTsFile(path.join(FRONTEND_SRC,'adapter-ui.ts'));
const A=ctx.run('AdapterUI'),cases=JSON.parse(process.argv[2]),out={};
for(const [name,def] of Object.entries(cases))out[name]={uses:A.usesPayee(def),modes:[...A.payeeModes(def)].sort(),
  legacyPaymentKey:A.settingApplies('assist.payment_ocr',def),payeeKey:A.settingApplies('print.payee_mode',def),pdfKey:A.settingApplies('print.numbering',def),titleKey:A.settingApplies('entry.default_title_id',def)};
console.log(JSON.stringify(out));
"""
    result=run_node_script(script,json.dumps(cases))
    found=json.loads(result.stdout)
    assert all(not row['legacyPaymentKey'] for row in found.values())
    # BITFSAE 默认是统一收款：要收款对象，但不出现「分别收款」。
    assert found['bitfsae']['uses'] and found['bitfsae']['modes']==['single'] and found['bitfsae']['payeeKey']
    assert found['bitfsae']['pdfKey'] and found['bitfsae']['titleKey']
    # 方案设置选了分别收款，才会出现按报账人指定。
    assert found['bitfsae_by_claimant']['modes']==['by_claimant']
    # 通用方案没有任何输出要收款对象，也没有配置抬头：这些入口和设置都不出现。
    assert not found['generic']['uses'] and found['generic']['modes']==[]
    assert not found['generic']['payeeKey'] and not found['generic']['titleKey'] and found['generic']['pdfKey']


def _run_adapter_ui(script, payload):
    """在 Node 里加载真实的 adapter-ui.ts，把 payload 交给 script，返回它打印的 JSON。"""
    import json

    harness=r"""
const path=require('node:path');
const {createTsSandbox,FRONTEND_SRC}=require(process.argv[1]);
const ctx=createTsSandbox({
  esc:value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
});
ctx.loadTsFile(path.join(FRONTEND_SRC,'adapter-ui.ts'));
function render(name, props) {
  const component=ctx.loadSubModule(path.join(FRONTEND_SRC,'adapter',name+'.vue')).default;
  const host=ctx.sandbox.document.createElement('div');
  const app=ctx.sandbox.Vue.createApp(component,props);
  app.mount(host);
  const result={html:host.innerHTML,values:[...host.querySelectorAll('[data-output-name]')].map(n=>n.value)};
  app.unmount();
  return result;
}
const A={...ctx.run('AdapterUI'),
  diagnosticsMarkup:(items,entries)=>render('DiagnosticsList',{items,entries}).html,
  exportNames:(groups,outputNames={},invalidNames=new Set())=>render('ExportOutputItem',{
    groups,outputNames,invalidNames,row:{supported:true,checked:true,output:{id:'docx'},definition:null}
  })
};
const input=JSON.parse(process.argv[2]);
"""+script
    result=run_node_script(harness,json.dumps(payload))
    return json.loads(result.stdout)


def test_export_dialog_uses_current_scheme_defaults_for_historical_entries():
    out=_run_adapter_ui(r"""
const outputs=[{id:'note',default_selected:true},{id:'accept',default_selected:false},{id:'pdf',default_selected:false}];
const def=(configured)=>({effective_settings:configured?{'print.default_outputs':configured}:{},scheme:{default_outputs:['note']}});
const pick=(d,remembered)=>outputs.map(o=>A.defaultSelected(d,o,remembered)?o.id:null).filter(Boolean);
const base=JSON.stringify(['note','accept']);
console.log(JSON.stringify({
  noMemory:pick(def(['note','accept']),null),
  memory:pick(def(['note','accept']),{ids:['pdf'],base}),
  // 在设置里把默认输出改成别的：以新的为准，旧记忆作废。
  settingsChanged:pick(def(['note']),{ids:['pdf'],base}),
  packageDefault:pick(def(null),null),
  declaredFlag:pick({effective_settings:{},scheme:{}},null),
  explicitNone:pick(def([]),null),
  garbage:pick(def(['note']),{ids:'pdf',base:JSON.stringify(['note'])}),
  historical:outputs.filter(o=>A.defaultSelected(def(['note']),o,{ids:['note'],base:JSON.stringify(['note'])},def(['note','accept','pdf']))).map(o=>o.id),
  currentEmpty:outputs.filter(o=>A.defaultSelected(def(['note']),o,null,def([]))).map(o=>o.id),
  noConfigurationMemory:pick({effective_settings:{},scheme:{}},{ids:['pdf'],base:'null'}),
}));""",{})
    assert out['noMemory']==['note','accept']
    assert out['memory']==['note','accept']  # 本次临时选择不覆盖已配置的默认输出。
    assert out['settingsChanged']==['note']
    assert out['packageDefault']==['note']
    assert out['declaredFlag']==['note']        # 方案和设置都没配置时用输出自己的 default_selected
    assert out['explicitNone']==[]              # 明确保存「全不选」仍然是空选择
    assert out['garbage']==['note']
    assert out['historical']==['note','accept','pdf']
    assert out['currentEmpty']==[]
    assert out['noConfigurationMemory']==['pdf']


def test_export_dialog_shows_date_and_payee_rows_only_for_outputs_that_use_them():
    out=_run_adapter_ui(r"""
const single={effective_settings:{},scheme:{settings:{}}};
const byClaimant={effective_settings:{'print.payee_mode':'by_claimant'},scheme:{settings:{}}};
const sel=(definition,output,binding='s:r')=>({definition,output,binding});
const note={id:'note',type:'docx',payee_mode:'single'},cover={id:'cover',type:'docx',payee_mode:'none'},sheet={id:'sheet',type:'xlsx',payee_mode:'none'};
const pdf={id:'pdf',type:'pdf_bundle',payee_mode:'none'},generic={id:'generic_overview',type:'xlsx',payee_mode:'none'};
const state=(items)=>A.exportRowState(items);
console.log(JSON.stringify({
  nothing:state([]),
  word:state([sel(single,note)]),
  wordNoPayee:state([sel(single,cover)]),
  templatedExcel:state([sel(single,sheet)]),
  pdfOnly:state([sel(single,pdf)]),
  genericOnly:state([sel(null,generic,'')]),
  perClaimant:state([sel(byClaimant,note)]),
  mixed:state([sel(byClaimant,note),sel(single,note)]),
}));""",{})
    assert out['nothing']=={'date':False,'payee':False,'byClaimantOnly':False}
    assert out['word']=={'date':True,'payee':True,'byClaimantOnly':False}
    assert out['wordNoPayee']['date'] and not out['wordNoPayee']['payee']
    assert out['templatedExcel']['date'] and not out['templatedExcel']['payee']    # 适配包的 xlsx 模板也可以引用 export.date
    assert not out['pdfOnly']['date'] and not out['pdfOnly']['payee']
    assert not out['genericOnly']['date'] and not out['genericOnly']['payee']
    assert out['perClaimant']=={'date':True,'payee':True,'byClaimantOnly':True}
    assert out['mixed']['byClaimantOnly'] is False                                  # 只要有统一收款的输出，就要选本次收款对象


def test_one_generate_button_checks_first_warns_once_and_never_runs_a_blocked_plan():
    out=_run_adapter_ui(r"""
const blocked={ok:false,diagnostics:[{code:'A',severity:'blocked',message:'缺发票'},{code:'A',severity:'blocked',message:'缺发票'},{code:'B',severity:'warning',message:'金额不一致'}]};
const warn={ok:true,diagnostics:[{code:'B',severity:'warning',message:'金额不一致'}]};
const clean={ok:true,diagnostics:[]};
console.log(JSON.stringify({
  first:A.runStep(null,false),
  afterWarningShown:A.runStep(warn,true),
  warnedButPlanBlocked:A.runStep(blocked,true),
  warnedFlagReset:A.runStep(warn,false),
  clean:A.afterCheck(clean),warn:A.afterCheck(warn),blocked:A.afterCheck(blocked),failedCall:A.afterCheck(null),
  split:A.splitDiagnostics(blocked),
  requiredIsBlocking:A.splitDiagnostics({diagnostics:[{code:'R',severity:'required',message:'x'},{code:'I',severity:'info',message:'y'}]}),
}));""",{})
    assert out['first']=='check' and out['afterWarningShown']=='execute'
    assert out['warnedButPlanBlocked']=='check' and out['warnedFlagReset']=='check'
    assert (out['clean'],out['warn'],out['blocked'],out['failedCall'])==('execute','warn','stop','stop')
    assert [d['message'] for d in out['split']['blocking']]==['缺发票']            # 多个文件重复报的同一条问题只留一条
    assert [d['code'] for d in out['split']['warnings']]==['B']
    assert [d['code'] for d in out['requiredIsBlocking']['blocking']]==['R'] and [d['code'] for d in out['requiredIsBlocking']['warnings']]==['I']


def test_export_diagnostics_keep_all_invoice_sources_and_do_not_hide_blockers():
    out=_run_adapter_ui(r"""
const items=[
  {code:'PAID_DIFFERS',severity:'warning',message:'金额不同',target:'a',group_id:'docx'},
  {code:'PAID_DIFFERS',severity:'warning',message:'金额不同',target:'a',group_id:'pdf'},
  {code:'PAID_DIFFERS',severity:'warning',message:'金额不同',entry_id:'b',group_id:'pdf'},
  {code:'PAID_DIFFERS',severity:'required',message:'金额不同',entry_id:'b'},
];
const split=A.splitDiagnostics({diagnostics:items});
console.log(JSON.stringify({
  split,
  html:A.diagnosticsMarkup([...split.blocking,...split.warnings],[{id:'a',invoice_no:'001'},{id:'b',invoice_no:'002'}]),
  noNumber:A.diagnosticsMarkup([{code:'X',severity:'info',message:'未填票号',entry_id:'c'}],[{id:'c'}]),
  oneNumber:A.diagnosticsMarkup([{code:'X',severity:'info',message:'未填票号',entry_id:'a'}],[{id:'a',invoice_no:'001'}]),
}));
""",{})
    assert len(out['split']['blocking'])==1
    assert len(out['split']['warnings'])==1
    assert len(out['split']['warnings'][0]['sources'])==3
    assert out['html'].count('金额不同')==2  # 同名阻断项不会让先出现的提醒吞掉。
    assert '涉及 2 个条目' in out['html'] and '001、002' in out['html']
    assert 'class="hint' not in out['html']
    # 单个条目有票号时仍按票号指认；没有票号时退回条目数量。
    assert '发票 001' in out['oneNumber']
    assert '1 个条目' in out['noNumber'] and '未填写发票号' not in out['noNumber']


def test_export_names_are_inline_inputs_that_keep_typed_names_and_escape_private_text():
    out=_run_adapter_ui(r"""
const groups=[{group_id:'one',filename:'材料<&>.docx',title:{name:'示例<大学>'},payee:{name:'张<三>',account_tail:'1234'}},{group_id:'two',filename:'无账号.docx',payee:{name:'单位'}}];
const warning=[{code:'W',severity:'warning',message:'核对<&>'},{code:'I',severity:'info',message:'仅供参考'}];
console.log(JSON.stringify({many:A.exportNames(groups),single:A.exportNames([groups[1]]),typed:A.exportNames([groups[1]],{two:'我的"名称"'},new Set(['two'])),notes:A.diagnosticsMarkup(warning)}));
""",{})
    assert out['many']['values']==['材料<&>', '无账号']
    assert '示例&lt;大学&gt; · 张&lt;三&gt;' in out['many']['html'] and '.docx' in out['many']['html']
    assert '1234' not in out['many']['html']
    assert 'export-name-label' not in out['single']['html'] and out['single']['values']==['无账号']
    assert out['typed']['values']==['我的"名称"'] and 'aria-invalid="true"' in out['typed']['html']
    assert 'aria-invalid' not in out['single']['html']
    assert 'is-warning' in out['notes'] and 'is-info' in out['notes'] and '核对&lt;&amp;&gt;' in out['notes']


def test_merged_payee_diagnostics_name_every_missing_field():
    out=_run_adapter_ui(r"""
const diagnostics=['payee.bank_name','payee.account_number','payee.bank_name'].map(target=>({code:'MISSING_PAYEE_FIELD',severity:'required',message:'收款信息缺项',target}));
console.log(JSON.stringify(A.diagnosticsMarkup(diagnostics)));
""",{})
    assert out.count('收款信息缺项')==1
    assert '需补充：开户行、账号' in out
    assert 'payee.' not in out


def test_selected_cards_use_a_quiet_wash_not_a_heavy_ring():
    css=read_styles_source()
    selected=css.split('.entry-card.selected {',1)[1].split('}',1)[0]
    assert 'var(--card-selected-wash)' in selected and 'border-color: var(--primary-line);' in selected
    assert 'box-shadow' not in selected  # the old 2px outer ring
    assert css.count('--card-selected-wash: rgba(') == 2  # light and dark themes
    # 选中另有一条左缘短竖线作形状线索，键盘焦点的光晕规则不能丢。
    bar=css.split('.entry-card.selected::before {',1)[1].split('}',1)[0]
    assert 'width: 3px' in bar and 'var(--primary)' in bar
    for selector in ('.entry-card.selected:focus-visible', '.entry-card.selected.detail-return-focus:focus'):
        focus = re.search(re.escape(selector) + r'[^{}]*\{([^}]+)\}', css)
        assert focus and 'border-color: var(--primary)' in focus[1] and 'box-shadow:' in focus[1]


def test_card_title_dot_has_distinct_colours_in_both_themes():
    css=read_styles_source()
    entry_card=(FRONTEND_SRC/'entries/EntryCard.vue').read_text('utf-8')
    colours=['blue','green','amber','purple','teal','red']
    light=[css.split(f'.title-{name} {{ --dot:',1)[1].split(';',1)[0] for name in colours]
    dark=[css.split(f':root[data-theme="dark"] .title-{name} {{ --dot:',1)[1].split(';',1)[0] for name in colours]
    assert len(set(light))==6 and len(set(dark))==6
    # 圆点和名称同属一项，名称过长换行时不会把圆点单独留在上一行。
    wrap=entry_card.split('<span class="entry-title-wrap">',1)[1].split('</span>\n          <EntryBadges',1)[0]
    assert 'v-if="model.showTitleDot"' in wrap and '<span class="entry-item-title"' in wrap
    # 按抬头分组或已筛选到某个抬头时整页同一个抬头，不画圆点。
    from tests.test_selection_performance import run_selection
    run_selection(r"""
globalThis.AdapterUI = { cardActions: () => '', settings: () => ({}), bindCardActions() {} };
const entry = {id: 'sample', title: '示例', total: '1.00'};
filterState.groupBy = 'none';
assert.ok(renderTestCard(entry).querySelector('.entry-title-dot'));
filterState.activeTitle = '示例';
assert.equal(renderTestCard(entry).querySelector('.entry-title-dot'), null);
filterState.activeTitle = '';
filterState.groupBy = 'title';
assert.equal(renderTestCard(entry).querySelector('.entry-title-dot'), null);
""")


def test_print_outputs_merge_generic_equivalents_and_keep_custom_outputs():
    out=_run_adapter_ui(r"""
const item=(id,type)=>({output:{id,type,label:id},binding:'s:r',definition:{}});
const rows=A.exportOutputRows([item('note','docx'),item('accept','docx'),item('materials','pdf_bundle'),item('overview','xlsx'),item('attachments','attachment_zip')]);
const custom=A.exportOutputRows([item('one','xlsx'),item('two','xlsx')]);
console.log(JSON.stringify({rows,custom,unbound:A.exportOutputRows([]),
 pdf:A.outputDescription({type:'pdf_bundle',pdf:{include_roles:['invoice','payment_screenshot','inspection_pdf']}},{}),
 claimant:A.outputDescription({type:'attachment_zip',attachments:{group_by:['title','claimant']}},{}),
 entry:A.outputDescription({type:'attachment_zip'},null),
 overview:A.outputDescription({type:'xlsx'},null)}));
""",{})
    assert len(out['rows'])==5
    assert [row['label'] for row in out['rows'] if row.get('label')]==['材料 PDF','总览 Excel','附件整理包']
    assert all(len(row['alternatives'])==2 for row in out['rows'] if row['output']['type'] in ('pdf_bundle','attachment_zip'))
    assert next(row for row in out['rows'] if row['output']['type']=='xlsx')['alternatives']==[]
    assert len([row for row in out['custom'] if row['output']['type']=='xlsx'])==2
    assert len(out['unbound'])==3
    assert out['pdf']=='拼接发票、付款截图、查验单'
    assert out['claimant']=='按抬头、报账人整理原文件'
    assert out['entry']=='按抬头、每个条目整理原文件'
    assert out['overview']=='汇总条目、金额、材料状态和备注'


def test_material_split_outputs_only_list_printable_materials_that_really_exist():
    out=_run_adapter_ui(r"""
const roles=[
  {id:'invoice',label:'发票',order:0,presentation:'visible'},
  {id:'payment_screenshot',label:'付款截图',order:1,presentation:'visible'},
  {id:'physical_image',label:'实物图',order:2,presentation:'visible'},
  {id:'inspection_pdf',label:'查验单',order:3,presentation:'visible'},
];
const att=(type,name,extra={})=>({type,original_name:name,...extra});
const entry=(id,attachments,extra={})=>({id,scheme_revision_id:'r2',material_roles:roles,attachments,...extra});
const ids=(items)=>A.materialSplitOutputs(items).map(item=>item.id);
console.log(JSON.stringify({
  invoiceAndPayment:ids([entry('a',[att('invoice_pdf','invoice.pdf'),att('payment_screenshot','pay.png')])]),
  withPhysical:ids([entry('a',[att('invoice_pdf','invoice.pdf'),att('payment_screenshot','pay.png'),att('physical_image','box.jpg')])]),
  xmlOnly:ids([entry('a',[att('invoice_xml','invoice.xml')])]),
  oldRevision:ids([entry('a',[att('invoice_pdf','old.pdf',{role_definition_revision_id:'r1'}),att('payment_screenshot','old.png',{role_definition_revision_id:'r1'})])]),
  oldRevisionMixed:ids([entry('a',[att('invoice_pdf','new.pdf'),att('payment_screenshot','old.png',{role_definition_revision_id:'r1'})])]),
  legacyAttachment:ids([entry('a',[att('invoice_pdf','legacy.pdf')])]),
  union:ids([entry('a',[att('invoice_pdf','a.pdf'),att('payment_screenshot','a.png')]),entry('b',[att('payment_screenshot','b.png'),att('inspection_pdf','b.pdf')])]),
  customRole:ids([entry('a',[att('other','contract.pdf',{role_id:'custom:org.tests:contract'})])]),
  reordered:ids([entry('a',[att('invoice_pdf','a.pdf'),att('payment_screenshot','a.png'),att('physical_image','a.jpg')],
    {material_roles:[{id:'invoice',label:'发票',order:9},{id:'payment_screenshot',label:'付款截图',order:1},{id:'physical_image',label:'实物图',order:5}]})]),
}));
""",{})
    assert out['invoiceAndPayment']==['generic_pdf_invoice','generic_pdf_payment_screenshot']
    assert out['withPhysical']==['generic_pdf_invoice','generic_pdf_payment_screenshot','generic_pdf_physical_image']
    assert out['xmlOnly']==[]                                                   # 只有 XML，拼不成发票 PDF
    assert out['oldRevision']==['generic_pdf_invoice','generic_pdf_payment_screenshot']  # 旧修订的附件仍属于条目，仍可拼接
    assert out['oldRevisionMixed']==['generic_pdf_invoice','generic_pdf_payment_screenshot']
    assert out['legacyAttachment']==['generic_pdf_invoice']                      # 没有修订标记的历史附件照常计算
    assert out['union']==['generic_pdf_invoice','generic_pdf_payment_screenshot','generic_pdf_inspection_pdf']
    assert out['customRole']==[]                                                 # 自定义材料由「材料 PDF」统一拼接
    assert out['reordered']==['generic_pdf_payment_screenshot','generic_pdf_physical_image','generic_pdf_invoice']


def test_material_output_memory_keeps_only_materials_that_are_currently_unavailable():
    out=_run_adapter_ui(r"""
const all=new Set(['generic_pdf_invoice','generic_pdf_payment_screenshot','generic_pdf_physical_image']);
console.log(JSON.stringify({
  uncheckedVisible:A.mergeMaterialMemory([],['generic_pdf_invoice'],new Set(['generic_pdf_invoice']),all),
  hiddenRemembered:A.mergeMaterialMemory([],['generic_pdf_invoice','generic_pdf_physical_image'],new Set(['generic_pdf_invoice']),all),
  noDuplicate:A.mergeMaterialMemory(['generic_pdf_invoice'],['generic_pdf_invoice'],new Set(),all),
  disabledPreserved:A.mergeMaterialMemory([],['generic_pdf_payment_screenshot'],new Set(['generic_pdf_invoice']),all),
}));
""",{})
    assert out['uncheckedVisible']==[]                                      # 看得见但取消的材料不写回
    assert out['hiddenRemembered']==['generic_pdf_physical_image']          # 暂时没有的材料沿用上次勾选
    assert out['noDuplicate']==['generic_pdf_invoice']                      # 已选中的材料不重复写入
    assert out['disabledPreserved']==['generic_pdf_payment_screenshot']     # 组件不可用时不清掉记忆


def test_bitfsae_recovery_prompt_wiring_and_first_run_order():
    import json

    startup_ts = (FRONTEND_SRC / 'workspace/startup.ts').read_text('utf-8')
    assert 'AdapterUI.maybePromptBitfsaeRecovery(data.scheme_recovery)' in startup_ts

    script = r"""
const path = require('node:path');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);

const calls = [];
const toasts = [];
let setupNeedsSelection = true;

const ctx = createTsSandbox({
  crypto: require('node:crypto'),
  el: (tag, cls) => {
    const node = ctx.sandbox.document.createElement(tag);
    if (cls) node.className = cls;
    return node;
  },
  $: (sel, root = ctx.sandbox.document) => root.querySelector(sel),
  esc: (v) => String(v ?? ''),
  handleSecondaryLaunch: () => {},
  toast: (msg, kind) => toasts.push({ msg, kind }),
  refreshTitleOptions: async () => calls.push('refreshTitleOptions'),
  loadBatches: async () => calls.push('loadBatches'),
  refreshEntries: async () => calls.push('refreshEntries'),
  profileState: {},
  preferenceState: {},
  TITLE_CLASS: {},
  TITLE_SHORT: {},
  Api: {
    adapterSetupState: async () => ({ needs_selection: setupNeedsSelection }),
    completeAdapterSetup: async (id) => {
      setupNeedsSelection = false;
      calls.push(['completeAdapterSetup', id]);
    },
    listSchemes: async () => [
      { id: 'other', name: '其他', package_id: 'org.other', is_default: false, definition: { scheme: { titles: [], settings: {} }, effective_settings: {}, materials: [], outputs: [], rules: [], fields: [], manifest: { name: '其他', description: 'x' } } },
      { id: 'gen', name: '通用方案', package_id: 'org.tidoc.generic', is_default: false, definition: { scheme: { titles: [], settings: {} }, effective_settings: {}, materials: [], outputs: [], rules: [], fields: [], manifest: { name: '通用方案', description: 'generic' } } },
      { id: 'bit', name: 'BITFSAE 车队', package_id: 'org.bitfsae.reimbursement', is_default: true, definition: { scheme: { titles: [], settings: {} }, effective_settings: {}, materials: [], outputs: [], rules: [], fields: [], manifest: { name: 'BITFSAE 车队', description: 'bitfsae' } } },
    ],
    materialRequirements: async () => ({}),
    paymentAiSettings: async () => ({ enabled: false, available: false }),
    restoreDefaultBitfsaeScheme: async () => {
      calls.push('restoreDefaultBitfsaeScheme');
      return { target_scheme_name: 'BITFSAE 车队报账', rebound_entries: 2 };
    },
    dismissBitfsaeSchemeRecovery: async (permanent) => {
      calls.push(['dismissBitfsaeSchemeRecovery', Boolean(permanent)]);
    },
  },
});

const modalRoot = ctx.sandbox.document.getElementById('modalRoot');
ctx.sandbox.Element.prototype.scrollIntoView = () => {};
const modalMod = ctx.loadSubModule(path.join(FRONTEND_SRC, 'workspace/modal.ts'));
ctx.sandbox.modal = modalMod.modal;
ctx.sandbox.mkBtn = modalMod.mkBtn;
ctx.sandbox.openOnce = modalMod.openOnce;
ctx.sandbox.confirmDialog = modalMod.confirmDialog;

ctx.loadTsFile(path.join(FRONTEND_SRC, 'adapter-ui.ts'));
const A = ctx.run('AdapterUI');

(async () => {
  // 1. A.setup() opens real modal with SetupChoiceDialog: org.bitfsae.reimbursement first, org.tidoc.generic second
  const setupPromise = A.setup();
  await new Promise((r) => setTimeout(r, 10));
  const setupMask = modalRoot.querySelector('.modal-mask');
  const choiceTexts = [...setupMask.querySelectorAll('.adapter-choice b')].map((b) => b.textContent);
  const setupWrapperCount = setupMask.querySelector('.modal-body').children.length;
  setupMask.querySelector('.adapter-choice').click();
  await setupPromise;

  // 2. maybePromptBitfsaeRecovery: should_prompt=false does nothing
  await A.maybePromptBitfsaeRecovery({ should_prompt: false });
  const opensWhenFalse = modalRoot.querySelectorAll('.modal-mask').length;

  // 3. maybePromptBitfsaeRecovery: confirm restores scheme & refreshes
  await A.maybePromptBitfsaeRecovery({
    should_prompt: true,
    is_default_bitfsae: false,
    current_scheme_name: '其他方案',
    target_scheme_name: 'BITFSAE 车队报账',
    active_entry_count: 2,
    active_batch_count: 1,
  });
  const mask1 = modalRoot.querySelector('.modal-mask');
  const recoveryHasNoExtraWrapper = mask1.querySelector('.modal-body > #bitfsaeRecoveryOptOut, .modal-body > label.hub-inline-check') !== null;
  const buttons1 = [...mask1.querySelectorAll('.modal-foot button')];
  buttons1.find((b) => b.textContent === '回到 BITFSAE 方案').click();
  await new Promise((r) => setTimeout(r, 20));

  // 4. maybePromptBitfsaeRecovery: close button with opt-out calls dismiss(true) via onClose before unmount
  await A.maybePromptBitfsaeRecovery({ should_prompt: true, is_default_bitfsae: true });
  const mask2 = modalRoot.querySelector('.modal-mask');
  const optOutBox = mask2.querySelector('#bitfsaeRecoveryOptOut');
  optOutBox.checked = true;
  optOutBox.dispatchEvent(new ctx.sandbox.Event('change', { bubbles: true }));
  mask2.querySelector('.modal-close').click();
  await new Promise((r) => setTimeout(r, 20));

  console.log(JSON.stringify({
    choiceTexts,
    setupWrapperCount,
    opensWhenFalse,
    recoveryHasNoExtraWrapper,
    remainingModals: modalRoot.querySelectorAll('.modal-mask').length,
    calls,
    toasts,
  }));
})().catch((e) => { console.error(e); process.exitCode = 1; });
"""
    out = json.loads(run_node_script(script).stdout)
    assert out['choiceTexts'] == ['BITFSAE 车队', '通用方案']
    assert out['setupWrapperCount'] == 4  # p.hint + 2 .adapter-choice + ghost import button directly in .modal-body
    assert ['completeAdapterSetup', 'bit'] in out['calls']
    assert out['opensWhenFalse'] == 0
    assert out['recoveryHasNoExtraWrapper'] is True
    assert out['remainingModals'] == 0
    assert 'restoreDefaultBitfsaeScheme' in out['calls']
    assert 'refreshTitleOptions' in out['calls']
    assert 'loadBatches' in out['calls']
    assert 'refreshEntries' in out['calls']
    assert ['dismissBitfsaeSchemeRecovery', True] in out['calls']
    assert out['toasts'][-1]['kind'] == 'ok'


def test_scheme_and_print_models_preserve_settings_and_extra_field_collection():
    import json

    script = r"""
const path = require('node:path');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);
const ctx = createTsSandbox({
  esc: (v) => String(v ?? ''),
});
const schemeModel = ctx.loadSubModule(path.join(FRONTEND_SRC, 'adapter/schemeModel.ts'));
const printModel = ctx.loadSubModule(path.join(FRONTEND_SRC, 'adapter/printModel.ts'));

const scheme = {
  id: 's1',
  name: '测试方案',
  package_id: 'org.test',
  package_version: '1.0.0',
  revision_id: 'r1',
  settings_baseline: { 'print.numbering': true, 'entry.suggested_tags': ['差旅'] },
  requirements: { payment_screenshot: true, physical_image: false },
  requirements_baseline: { payment_screenshot: true, physical_image: false },
  definition: {
    manifest: { name: '测试方案', author: 'BIT' },
    scheme: {
      titles: [{ id: 't1', name: '大学', tax_id: '123' }],
      settings: {
        'print.numbering': { editable: true },
        'print.amount_basis': { fixed: 'invoice' },
      },
    },
    effective_settings: { 'print.numbering': false, 'print.amount_basis': 'invoice' },
    materials: [{ id: 'invoice', label: '发票', min_count: 1 }],
    outputs: [{ id: 'pdf', label: '材料 PDF', type: 'pdf_bundle', payee_mode: 'none' }],
    rules: [{ message: '规则一' }],
    fields: [
      { id: 'note', label: '导出说明', type: 'text', scope: 'export', default: '默认值' },
      { id: 'bnote', label: '批次说明', type: 'text', scope: 'batch' },
    ],
  },
  settings_descriptions: {
    'print.numbering': { type: 'boolean', value: false, default: true },
    'print.amount_basis': { type: 'select', enum: ['invoice', 'paid'], value: 'invoice', default: 'invoice' },
    'entry.suggested_tags': { type: 'multiselect', value: ['差旅', '办公'], default: ['差旅'] },
  },
};

const builtSettings = schemeModel.buildSettingItems(scheme);
builtSettings.items['print.numbering'].rawValue = true; // reset back to baseline -> should go into clear
builtSettings.items['entry.suggested_tags'].rawValue = '差旅、餐饮'; // changed -> should go into settings
const updatePayload = schemeModel.buildSchemeUpdatePayload({
  isTitlesDirty: false,
  normalizedTitles: [],
  requirementRows: schemeModel.buildRequirementRows(scheme),
  visibleKeys: builtSettings.visibleKeys,
  settingItems: builtSettings.items,
});

const entries = [
  {
    id: 'e1',
    scheme_id: 's1',
    scheme_revision_id: 'r1',
    batches: [{ id: 'b1', name: '一月报销' }],
    adapter: { scheme_name: '测试方案', definition: scheme.definition },
    attachments: [{ id: 'a1', type: 'invoice_pdf', original_name: 'a.pdf' }],
  },
  {
    id: 'e2',
    scheme_id: 's1',
    scheme_revision_id: 'r1',
    batches: [],
    adapter: { scheme_name: '测试方案', definition: scheme.definition },
    attachments: [],
  },
];
const bindings = printModel.buildPrintBindings(entries);
const extraSections = printModel.buildExtraFieldSections(entries, bindings);

console.log(JSON.stringify({
  lockedBasis: builtSettings.items['print.amount_basis'].locked,
  updatePayload,
  extraKinds: extraSections.map((s) => s.kind),
  batchBtnLabel: extraSections.find((s) => s.kind === 'batchBtn')?.label,
}));
"""
    out = json.loads(run_node_script(script).stdout)
    assert out['lockedBasis'] is True
    assert out['updatePayload']['clear'] == ['print.numbering']
    assert out['updatePayload']['settings']['entry.suggested_tags'] == ['差旅', '餐饮']
    assert out['extraKinds'] == ['exportForm', 'batchBtn', 'unbatchedForm']
    assert out['batchBtnLabel'] == '填写「一月报销」的批次信息'


def test_payee_edit_and_edit_fields_dialogs_use_declarative_schema_form():
    import json

    script = r"""
const path = require('node:path');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);
const previewCalls = [];
const ctx = createTsSandbox({
  Api: {
    previewFormDescription: async (scope, ownerId, values) => {
      previewCalls.push({ scope, ownerId, values });
      return {
        fields: [
          { id: 'kind', label: '类型', type: 'text', visible: true },
          { id: 'extra', label: '补充', type: 'text', visible: values.kind === 'special' },
        ],
      };
    },
  },
});
const mountMod = ctx.loadSubModule(path.join(FRONTEND_SRC, 'mount.ts'));
const PayeeEditDialog = ctx.loadSubModule(path.join(FRONTEND_SRC, 'adapter/PayeeEditDialog.vue')).default;
const EditFieldsDialog = ctx.loadSubModule(path.join(FRONTEND_SRC, 'adapter/EditFieldsDialog.vue')).default;

async function chooseSelectOption(host, selector, labelText) {
  const target = host.querySelector(selector);
  const trigger = target.classList.contains('select-trigger') ? target : target.querySelector('.select-trigger');
  trigger.click();
  await ctx.sandbox.Vue.nextTick();
  const menu = ctx.sandbox.document.getElementById('selectMenu');
  const option = [...menu.querySelectorAll('.select-menu-option')].find((o) => o.textContent.includes(labelText));
  option.click();
  await ctx.sandbox.Vue.nextTick();
  return trigger;
}

(async () => {
  // 1. PayeeEditDialog hides bank_name and account_number when account_type is 'none'
  const payeeHost = ctx.sandbox.document.createElement('div');
  ctx.sandbox.document.body.append(payeeHost);
  const payeeMounted = mountMod.mountVue(payeeHost, PayeeEditDialog, {
    person: null,
    scheme: { definition: { effective_settings: { 'payee.personnel_number_label': '工号' } } },
  });
  const rowsBefore = [...payeeHost.querySelectorAll('.form-row')];
  const hiddenBefore = rowsBefore.map((r) => r.hidden);
  const accountLabel = rowsBefore[3].querySelector('label');
  const trigger = await chooseSelectOption(payeeHost, '.select-field', '不使用账户');
  const hiddenAfter = [...payeeHost.querySelectorAll('.form-row')].map((r) => r.hidden);
  const payeeValues = payeeMounted.instance.values();
  const nativeSelectCount = payeeHost.querySelectorAll('select').length;
  const labelForMatchesTrigger = accountLabel.getAttribute('for') === trigger.getAttribute('id');

  // 2. EditFieldsDialog renders history_values declaratively and refreshes visibility on change
  const editHost = ctx.sandbox.document.createElement('div');
  const editMounted = mountMod.mountVue(editHost, EditFieldsDialog, {
    scope: 'entry',
    ownerId: 'e1',
    description: {
      scheme_id: 's1',
      revision_id: 'r1',
      fields: [
        { id: 'kind', label: '类型', type: 'text' },
        { id: 'extra', label: '补充', type: 'text', visible: false, visible_when: { field: 'kind' } },
      ],
      values: { kind: '' },
      history_values: [{ label: '旧字段', value: '历史值' }],
    },
  });
  const extraHiddenBefore = editHost.querySelectorAll('.form-row')[1].hidden;
  const kindInput = editHost.querySelectorAll('.form-row')[0].querySelector('input');
  kindInput.value = 'special';
  kindInput.dispatchEvent(new ctx.sandbox.Event('change', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 10));
  const extraHiddenAfter = editHost.querySelectorAll('.form-row')[1].hidden;
  const historyText = editHost.querySelector('details')?.textContent || '';

  console.log(JSON.stringify({
    hiddenBefore,
    hiddenAfter,
    payeeValues,
    nativeSelectCount,
    labelForMatchesTrigger,
    extraHiddenBefore,
    extraHiddenAfter,
    historyText,
    previewCount: previewCalls.length,
  }));
})().catch((e) => { console.error(e); process.exitCode = 1; });
"""
    out = json.loads(run_node_script(script).stdout)
    assert out['hiddenBefore'] == [False, False, False, False, False, False]
    assert out['hiddenAfter'] == [False, False, False, False, True, True]
    assert 'bank_name' not in out['payeeValues'] and 'account_number' not in out['payeeValues']
    assert out['payeeValues']['account_type'] == 'none'
    assert out['nativeSelectCount'] == 0
    assert out['labelForMatchesTrigger'] is True
    assert out['extraHiddenBefore'] is True
    assert out['extraHiddenAfter'] is False
    assert '历史信息' in out['historyText'] and '历史值' in out['historyText']
    assert out['previewCount'] == 1


def test_print_dialog_scheme_settings_and_batch_dialogs_behave_declaratively():
    import json

    script = r"""
const path = require('node:path');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);

const apiCalls = [];
const footerStates = [];
const ctx = createTsSandbox({
  esc: (v) => String(v ?? ''),
  confirmDialog: async () => true,
  refreshTitleOptions: async () => {},
  renderEntries: () => {},
  toast: (msg, kind) => apiCalls.push(['toast', msg, kind]),
  taskProgress: () => ({ update() {}, fraction() {}, cancelable() {}, close() {} }),
  Api: {
    previewExport: async (ids, outputs, options) => {
      apiCalls.push(['previewExport', ids, outputs, options]);
      return { plan_id: 'plan-1', ok: true, diagnostics: [], groups: [{ group_id: 'g1', output_id: outputs[0], scheme_id: 's1', revision_id: 'r1', filename: '报销单.docx' }] };
    },
    cancelExport: async () => {},
    runExport: async () => ({ status: 'completed', job_id: 'job-1' }),
    getExportProgress: async () => null,
    schemeDetails: async (id) => makeScheme(id),
    getFormDescription: async () => ({ fields: [] }),
    listSchemes: async () => [makeScheme('s1')],
    updateScheme: async (id, rev, payload) => {
      apiCalls.push(['updateScheme', id, rev, payload]);
      return { current_revision_id: 'r2' };
    },
    updateBatchOutputSettings: async (id, payload) => {
      apiCalls.push(['updateBatchOutputSettings', id, payload]);
      return { updated_at: '2026-12-17T12:00:00' };
    },
  },
});

function makeScheme(id) {
  return {
    id,
    name: '测试方案',
    package_id: 'org.test',
    package_version: '1.0.0',
    revision_id: 'r1',
    is_default: true,
    settings_baseline: { 'print.numbering': true },
    requirements: { payment_screenshot: true },
    requirements_baseline: { payment_screenshot: true },
    definition: {
      manifest: { name: '测试方案', description: '说明' },
      scheme: {
        titles: [{ id: 't1', name: '大学', tax_id: '111' }],
        settings: { 'print.numbering': { editable: true } },
        default_outputs: ['doc1'],
      },
      effective_settings: { 'print.numbering': true },
      materials: [{ id: 'invoice', label: '发票', min_count: 1 }],
      outputs: [
        { id: 'doc1', label: '报销单', type: 'docx', payee_mode: 'none', default_selected: true },
        { id: 'pdf1', label: '材料 PDF', type: 'pdf_bundle', payee_mode: 'none' },
      ],
      rules: [],
      fields: [
        { id: 'exp_note', label: '导出备注', type: 'text', scope: 'export', default: '初值' },
        { id: 'batch_note', label: '批次备注', type: 'text', scope: 'batch', default: '批初值' },
      ],
    },
    settings_descriptions: {
      'print.numbering': { type: 'boolean', value: true, default: true },
    },
    settings_catalog: {
      'print.numbering': { type: 'boolean', default: true, scopes: ['batch'] },
    },
  };
}

const mountMod = ctx.loadSubModule(path.join(FRONTEND_SRC, 'mount.ts'));
const PrintDialog = ctx.loadSubModule(path.join(FRONTEND_SRC, 'adapter/PrintDialog.vue')).default;
const SchemeSettingsPage = ctx.loadSubModule(path.join(FRONTEND_SRC, 'adapter/SchemeSettingsPage.vue')).default;
const BatchFillDialog = ctx.loadSubModule(path.join(FRONTEND_SRC, 'adapter/BatchFillDialog.vue')).default;
const BatchFieldsDialog = ctx.loadSubModule(path.join(FRONTEND_SRC, 'adapter/BatchFieldsDialog.vue')).default;
const logic = ctx.loadSubModule(path.join(FRONTEND_SRC, 'adapter/logic.ts'));

(async () => {
  const scheme = makeScheme('s1');
  // 1. PrintDialog
  const printHost = ctx.sandbox.document.createElement('div');
  const printMounted = mountMod.mountVue(printHost, PrintDialog, {
    ids: ['e1', 'e2'],
    entries: [
      { id: 'e1', scheme_id: 's1', scheme_revision_id: 'r1', batches: [{ id: 'b1', name: '批次A' }], adapter: { scheme_name: '测试方案', definition: scheme.definition }, attachments: [] },
      { id: 'e2', scheme_id: 's1', scheme_revision_id: 'r1', batches: [], adapter: { scheme_name: '测试方案', definition: scheme.definition }, attachments: [] },
    ],
    initialPeople: [],
    component: { available: true, ipc_versions: [2], renderers: ['docx', 'pdf_bundle'], pdf_features: [] },
    liveSchemes: new Map([['s1', scheme]]),
    getModal: () => ({ mask: printHost, body: printHost, close() {} }),
    onSyncFooter: (s) => footerStates.push(s),
    onOpenPayees: () => {},
    onEditFields: () => {},
    onOpenJobs: async () => {},
  });
  const extraInputs = [...printHost.querySelectorAll('.export-fields .schema-form input')];
  extraInputs[0].value = '已改导出';
  extraInputs[0].dispatchEvent(new ctx.sandbox.Event('input', { bubbles: true }));
  await printMounted.instance.handleRun();

  // 2. SchemeSettingsPage
  const schemeHost = ctx.sandbox.document.createElement('div');
  ctx.sandbox.document.body.append(schemeHost);
  let dirtyCount = 0;
  const schemeMounted = mountMod.mountVue(schemeHost, SchemeSettingsPage, {
    initialScheme: scheme,
    initialSchemes: [scheme],
    initialHasSchemeFields: false,
    initialStopped: [],
    onRefreshState: async () => [scheme],
    onSyncFooter: (c) => { dirtyCount = c; },
    onScrollTop: () => {},
    onImportPackage: async () => null,
    onOpenPayees: () => {},
    onOpenCopy: () => {},
    onOpenExport: () => {},
    onOpenHistory: () => {},
    onOpenEditFields: () => {},
  });
  const numberingSwitch = schemeHost.querySelector('input[role="switch"]');
  numberingSwitch.checked = false;
  numberingSwitch.dispatchEvent(new ctx.sandbox.Event('change', { bubbles: true }));
  await ctx.sandbox.Vue.nextTick();
  const dirtyBeforeSave = dirtyCount;
  await schemeMounted.instance.save();

  // 3. BatchFillDialog
  const fillHost = ctx.sandbox.document.createElement('div');
  ctx.sandbox.document.body.append(fillHost);
  const fillMounted = mountMod.mountVue(fillHost, BatchFillDialog, {
    fields: [
      { id: 'f1', label: '字段一', type: 'text' },
      { id: 'f2', label: '字段二', type: 'integer' },
    ],
  });
  const fillTrigger = fillHost.querySelector('[data-batch-field] .select-trigger');
  fillTrigger.click();
  await ctx.sandbox.Vue.nextTick();
  const fillMenu = ctx.sandbox.document.getElementById('selectMenu');
  [...fillMenu.querySelectorAll('.select-menu-option')].find((o) => o.textContent.includes('字段二')).click();
  await ctx.sandbox.Vue.nextTick();
  const fillInput = fillHost.querySelector('[data-batch-control] input');
  fillInput.value = '42';
  fillInput.dispatchEvent(new ctx.sandbox.Event('input', { bubbles: true }));
  const batchFillResult = { field: fillMounted.instance.getSelectedFieldId(), value: fillMounted.instance.getValue() };

  // 4. BatchFieldsDialog
  const bfHost = ctx.sandbox.document.createElement('div');
  const spec = logic.buildOutputSettingsSpec(scheme.definition, scheme.settings_catalog, ['print.numbering'], { 'print.numbering': false });
  mountMod.mountVue(bfHost, BatchFieldsDialog, {
    batch: { id: 'b1', name: '批次A', updated_at: '2026-12-17T10:00:00' },
    sections: [{ id: 's1', revision: 'r1', scheme, hasBatchFields: true, hasSinglePayee: false, selectedPayeeId: '' }],
    people: [],
    outputSettingsSpec: spec,
    onEditFields: () => {},
  });
  const saveBatchBtn = [...bfHost.querySelectorAll('button')].find((b) => b.textContent === '保存批次输出设置');
  saveBatchBtn.click();
  await new Promise((r) => setTimeout(r, 10));

  console.log(JSON.stringify({
    extraFormCount: printHost.querySelectorAll('.export-fields .schema-form').length,
    extraBatchBtnCount: printHost.querySelectorAll('.export-fields button').length,
    dirtyBeforeSave,
    batchFillResult,
    apiCalls,
  }));
})().catch((e) => { console.error(e); process.exitCode = 1; });
"""
    out = json.loads(run_node_script(script).stdout)
    assert out['extraFormCount'] == 2
    assert out['extraBatchBtnCount'] == 1
    assert out['dirtyBeforeSave'] == 1
    assert out['batchFillResult'] == {'field': 'f2', 'value': '42'}
    preview_call = next(c for c in out['apiCalls'] if c[0] == 'previewExport')
    assert preview_call[3]['export_fields_by_binding']['s1:r1']['exp_note'] == '已改导出'
    assert preview_call[3]['batch_fields_by_binding']['s1:r1']['batch_note'] == '批初值'
    update_scheme = next(c for c in out['apiCalls'] if c[0] == 'updateScheme')
    assert update_scheme[3]['settings'] == {'print.numbering': False}
    update_batch = next(c for c in out['apiCalls'] if c[0] == 'updateBatchOutputSettings')
    assert update_batch[2] == {'print.numbering': False}


def test_adapter_and_schema_use_select_field_and_domain_state():
    import json

    # 1. Source-level guard: adapter & schema modules do not reference State, syncNativeSelects, or single-select <select>
    for rel_dir in ('adapter', 'schema'):
        for path in (FRONTEND_SRC / rel_dir).rglob('*'):
            if path.suffix not in ('.ts', '.vue'):
                continue
            src = path.read_text('utf-8')
            assert 'syncNativeSelects' not in src, str(path)
            assert 'enhanceNativeSelects' not in src, str(path)
            assert not re.search(r'\bState\b', src), str(path)
            if path.suffix == '.vue':
                if path.name == 'SchemaFieldRow.vue':
                    assert src.count('<select') == 1 and 'multiple' in src
                else:
                    assert '<select' not in src, str(path)

    script = r"""
const path = require('node:path');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);

const calls = [];
const profileState = {};
const preferenceState = {};
const makeScheme = (id, name, isDefault = false) => ({
  id,
  name,
  package_id: 'org.test',
  package_version: '1.0.0',
  revision_id: 'r1',
  is_default: isDefault,
  default_payee_id: '',
  profile_payee_mappings: {},
  settings_baseline: { 'print.amount_basis': 'invoice' },
  requirements: { payment_screenshot: false },
  requirements_baseline: { payment_screenshot: false },
  definition: {
    manifest: { name, description: '说明' },
    scheme: {
      titles: [{ id: 't1', name: '大学', short_name: '大学' }],
      settings: { 'print.amount_basis': { editable: true }, 'print.payee_mode': { editable: true } },
      default_outputs: ['pdf1'],
    },
    effective_settings: { 'print.amount_basis': 'invoice', 'print.payee_mode': 'by_claimant', 'entry.default_paid_to_invoice': true, 'entry.default_title_id': 't1' },
    materials: [{ id: 'invoice', label: '发票', min_count: 1 }],
    outputs: [
      { id: 'doc1', label: '报销单', type: 'docx', payee_mode: 'single', default_selected: true },
      { id: 'pdf1', label: '材料 PDF', type: 'pdf_bundle', payee_mode: 'none', default_selected: true },
    ],
    rules: [],
    fields: [{ id: 'ext_f', label: '扩展字段', type: 'text', scope: 'entry' }],
  },
  settings_descriptions: {
    'print.amount_basis': { type: 'select', enum: ['invoice', 'paid'], value: 'invoice', default: 'invoice' },
  },
});

const s1 = makeScheme('s1', '方案一', true);
const s2 = makeScheme('s2', '方案二', false);
const ctx = createTsSandbox({
  profileState,
  preferenceState,
  TITLE_CLASS: {},
  TITLE_SHORT: {},
  confirmDialog: async () => true,
  toast: (msg, kind) => calls.push(['toast', msg, kind]),
  taskProgress: () => ({ update() {}, fraction() {}, cancelable() {}, close() {} }),
  Api: {
    listSchemes: async () => [s1, s2],
    materialRequirements: async () => ({ payment_screenshot: false }),
    paymentAiSettings: async () => ({ enabled: true, available: true }),
    schemeDetails: async (id) => (id === 's2' ? s2 : s1),
    getFormDescription: async () => ({ fields: [] }),
    listPayees: async () => [{ id: 'p1', name: '张三', account_number: '622200001234' }],
    listProfiles: async () => [{ id: 'c1', name: '李四', reviewer: '王五' }],
    setSchemePayee: async (sid, pid) => calls.push(['setSchemePayee', sid, pid]),
    setPayeeMapping: async (sid, cid, pid) => calls.push(['setPayeeMapping', sid, cid, pid]),
    setBatchPayee: async (bid, sid, pid) => calls.push(['setBatchPayee', bid, sid, pid]),
    previewExport: async (ids, outputs, options) => {
      calls.push(['previewExport', ids, outputs, options]);
      return { plan_id: 'plan-x', ok: true, diagnostics: [], groups: [] };
    },
    cancelExport: async () => {},
    runExport: async () => ({ status: 'completed', job_id: 'job-x' }),
    getExportProgress: async () => null,
  },
});

const mountMod = ctx.loadSubModule(path.join(FRONTEND_SRC, 'mount.ts'));
ctx.loadTsFile(path.join(FRONTEND_SRC, 'schema-form.ts'));
const SchemaForm = ctx.run('SchemaForm');
const schemeStateMod = ctx.loadSubModule(path.join(FRONTEND_SRC, 'adapter/schemeState.ts'));
const PrintDialog = ctx.loadSubModule(path.join(FRONTEND_SRC, 'adapter/PrintDialog.vue')).default;
const SchemeSettingsPage = ctx.loadSubModule(path.join(FRONTEND_SRC, 'adapter/SchemeSettingsPage.vue')).default;
const ImportPackageDialog = ctx.loadSubModule(path.join(FRONTEND_SRC, 'adapter/ImportPackageDialog.vue')).default;
const RebindDialog = ctx.loadSubModule(path.join(FRONTEND_SRC, 'adapter/RebindDialog.vue')).default;
const PayeesDialog = ctx.loadSubModule(path.join(FRONTEND_SRC, 'adapter/PayeesDialog.vue')).default;
const BatchFieldsDialog = ctx.loadSubModule(path.join(FRONTEND_SRC, 'adapter/BatchFieldsDialog.vue')).default;

async function pickOption(host, triggerOrFieldSelector, optionText) {
  const el = host.querySelector(triggerOrFieldSelector);
  if (!el) throw Error(triggerOrFieldSelector + host.textContent);
  const trigger = el.classList.contains('select-trigger') ? el : el.querySelector('.select-trigger');
  trigger.click();
  await ctx.sandbox.Vue.nextTick();
  const menu = ctx.sandbox.document.getElementById('selectMenu');
  const opt = [...menu.querySelectorAll('.select-menu-option')].find((n) => n.textContent.includes(optionText));
  opt.click();
  await ctx.sandbox.Vue.nextTick();
  return trigger;
}

(async () => {
  // 1. schemeState.refresh populates profileState & preferenceState
  await schemeStateMod.refresh();

  // 2. SchemaForm select field uses SelectField, puts id on trigger, and focuses trigger on error link click
  const form = SchemaForm.create({
    fields: [{ id: 'basis', label: '依据', type: 'select', options: [{ value: 'a', label: '甲' }, { value: 'b', label: '乙' }] }],
    values: { basis: '' },
  });
  ctx.sandbox.document.body.append(form.root);
  const schemaLabel = form.root.querySelector('label');
  const schemaTrigger = await pickOption(form.root, '.select-field', '乙');
  const schemaValuesAfterPick = form.values();
  form.errors({ message: '错误', diagnostics: [{ target: 'basis', message: '必选' }] });
  form.root.querySelector('.schema-errors a').click();
  await ctx.sandbox.Vue.nextTick();
  await ctx.sandbox.Vue.nextTick();
  const schemaTriggerFocused = ctx.sandbox.document.activeElement === schemaTrigger;

  const advanced = SchemaForm.create({
    fields: [{ id: 'mode', label: '模式', type: 'select', presentation: 'advanced',
      options: [{ value: 'auto', label: '自动' }] }],
    values: { mode: '' },
  });
  ctx.sandbox.document.body.append(advanced.root);
  advanced.errors({ diagnostics: [{ target: 'mode', message: '选择模式' }] });
  const mode = advanced.root.querySelector('details .select-trigger');
  const assert = require('node:assert/strict');
  assert.equal(mode.getAttribute('aria-invalid'), 'true');
  assert.ok(mode.getAttribute('aria-describedby').split(' ').every(id => ctx.sandbox.document.getElementById(id)));
  advanced.root.querySelector('details').open = true;
  await pickOption(advanced.root, 'details .select-trigger', '自动');
  assert.equal(advanced.values().mode, 'auto');
  assert.notEqual(mode.getAttribute('aria-invalid'), 'true');
  assert.equal(advanced.root.querySelector('.field-error').textContent, '');
  advanced.destroy();

  // 3. PrintDialog + PrintAdjustSection
  const printHost = ctx.sandbox.document.createElement('div');
  ctx.sandbox.document.body.append(printHost);
  const printMounted = mountMod.mountVue(printHost, PrintDialog, {
    ids: ['e1'],
    entries: [{ id: 'e1', invoice_type: 'railway', scheme_id: 's1', scheme_revision_id: 'r1', batches: [], adapter: { scheme_name: '方案一', definition: s1.definition }, attachments: [] }],
    initialPeople: [{ id: 'p1', name: '张三', account_number: '622200001234' }],
    component: { available: true, ipc_versions: [2], renderers: ['docx', 'pdf_bundle'], pdf_features: ['page_layout'] },
    liveSchemes: new Map([['s1', s1]]),
    getModal: () => ({ mask: printHost, body: printHost, close() {} }),
    onSyncFooter: () => {},
    onOpenPayees: () => {},
    onEditFields: () => {},
    onOpenJobs: async () => {},
  });
  await pickOption(printHost, '[data-export-payee]', '张三');
  await pickOption(printHost, '[aria-label="材料 PDF的页面拼版"]', 'A4 横版 · 每页 2 张');
  await printMounted.instance.handleRun();

  // 4. SchemeSettingsPage + SchemeSettingRow
  const schemeHost = ctx.sandbox.document.createElement('div');
  ctx.sandbox.document.body.append(schemeHost);
  let dirty = 0;
  mountMod.mountVue(schemeHost, SchemeSettingsPage, {
    initialScheme: s1,
    initialSchemes: [s1, s2],
    initialHasSchemeFields: false,
    initialStopped: [],
    onRefreshState: async () => [s1, s2],
    onSyncFooter: (n) => { dirty = n; },
    onScrollTop: () => {},
    onImportPackage: async () => null,
    onOpenPayees: () => {},
    onOpenCopy: () => {},
    onOpenExport: () => {},
    onOpenHistory: () => {},
    onOpenEditFields: () => {},
  });
  const adapterTrigger = schemeHost.querySelector('#adapterScheme');
  await pickOption(schemeHost, '[aria-label="金额口径"]', '实付金额');
  const dirtyAfterSettingPick = dirty;
  await pickOption(schemeHost, '#adapterScheme', '方案二');
  await new Promise(setImmediate);
  const switchedTitle = schemeHost.querySelector('#adapterScheme [data-select-value]').textContent;

  // 5. ImportPackageDialog
  const importHost = ctx.sandbox.document.createElement('div');
  ctx.sandbox.document.body.append(importHost);
  const submitStates = [];
  const importMounted = mountMod.mountVue(importHost, ImportPackageDialog, {
    preview: {
      preview_id: 'prev-1',
      manifest: { name: '新包', package_id: 'org.test', package_version: '2.0.0' },
      diagnostics: [],
      conflicts: { s1: [{ id: 'c1', kind: 'local_override', message: '冲突一' }] },
    },
    schemes: [s1],
    onSyncSubmit: (u) => submitStates.push(u),
  });
  await pickOption(importHost, '[data-install-mode]', '更新已有方案');
  const unresolvedBefore = importMounted.instance.isUnresolved();
  await pickOption(importHost, '[aria-label="冲突一"]', '采用新方案');
  const unresolvedAfter = importMounted.instance.isUnresolved();

  // 6. RebindDialog
  const rebindHost = ctx.sandbox.document.createElement('div');
  ctx.sandbox.document.body.append(rebindHost);
  mountMod.mountVue(rebindHost, RebindDialog, {
    ids: ['e1'],
    entries: [{ id: 'e1', scheme_id: 's1', scheme_revision_id: 'r1', adapter: { definition: s1.definition }, material_roles: [] }],
    schemes: [s1, s2],
    onSyncButtons: () => {},
  });
  await new Promise(setImmediate);
  await pickOption(rebindHost, '[data-rebind-scheme]', '方案二');
  await new Promise(setImmediate);
  await pickOption(rebindHost, '[data-rebind-source="ext_f"]', '扩展字段');

  // 7. PayeesDialog & BatchFieldsDialog
  const payeesHost = ctx.sandbox.document.createElement('div');
  ctx.sandbox.document.body.append(payeesHost);
  const mixed = makeScheme('s1', '方案一');
  delete mixed.definition.scheme.settings['print.payee_mode'];
  delete mixed.definition.effective_settings['print.payee_mode'];
  mixed.definition.outputs.push({ id: 'doc2', type: 'docx', payee_mode: 'by_claimant' });
  mountMod.mountVue(payeesHost, PayeesDialog, {
    schemeId: 's1',
    initialPeople: [{ id: 'p1', name: '张三', account_number: '622200001234' }],
    initialScheme: mixed,
    initialClaimants: [{ id: 'c1', name: '李四', reviewer: '王五' }],
    onEditPayee: () => {},
  });
  await pickOption(payeesHost, '[aria-label="默认收款对象"]', '张三');
  await pickOption(payeesHost, '[aria-label="李四"]', '张三');

  const bfHost = ctx.sandbox.document.createElement('div');
  ctx.sandbox.document.body.append(bfHost);
  mountMod.mountVue(bfHost, BatchFieldsDialog, {
    batch: { id: 'b1', name: '批次一' },
    sections: [{ id: 's1', revision: 'r1', scheme: s1, hasBatchFields: false, hasSinglePayee: true, selectedPayeeId: '' }],
    people: [{ id: 'p1', name: '张三', account_number: '622200001234' }],
    outputSettingsSpec: null,
    onEditFields: () => {},
  });
  await pickOption(bfHost, '[aria-label="本批次收款对象"]', '张三');
  await new Promise(setImmediate);

  const hosts = [form.root, printHost, schemeHost, importHost, rebindHost, payeesHost, bfHost];
  const anyNativeSelect = hosts.some((h) => h.querySelector('select') !== null);

  console.log(JSON.stringify({
    profileSchemeId: profileState.scheme?.id,
    preferencePaid: preferenceState.defaultPaidToInvoice,
    preferenceTitle: preferenceState.defaultEntryTitle,
    preferenceAi: preferenceState.paymentAiEnabled,
    schemaLabelForMatches: schemaLabel.getAttribute('for') === schemaTrigger.getAttribute('id'),
    schemaValuesAfterPick,
    schemaTriggerFocused,
    adapterTriggerIsButton: adapterTrigger?.tagName === 'BUTTON' && adapterTrigger.classList.contains('select-trigger'),
    dirtyAfterSettingPick,
    switchedTitle,
    unresolvedBefore,
    unresolvedAfter,
    anyNativeSelect,
    calls,
  }));
})().catch((e) => { console.error(e); process.exitCode = 1; });
"""
    out = json.loads(run_node_script(script).stdout)
    assert out['profileSchemeId'] == 's1'
    assert out['preferencePaid'] is True
    assert out['preferenceTitle'] == '大学'
    assert out['preferenceAi'] is True
    assert out['schemaLabelForMatches'] is True
    assert out['schemaValuesAfterPick'] == {'basis': 'b'}
    assert out['schemaTriggerFocused'] is True
    assert out['adapterTriggerIsButton'] is True
    assert out['dirtyAfterSettingPick'] == 1
    assert out['switchedTitle'] == '方案二'
    assert out['unresolvedBefore'] is True and out['unresolvedAfter'] is False
    assert out['anyNativeSelect'] is False
    preview_call = next(c for c in out['calls'] if c[0] == 'previewExport')
    assert preview_call[3]['payee_id'] == 'p1'
    assert ['setSchemePayee', 's1', 'p1'] in out['calls']
    assert ['setPayeeMapping', 's1', 'c1', 'p1'] in out['calls']
    assert ['setBatchPayee', 'b1', 's1', 'p1'] in out['calls']


def test_adapter_modal_flows_use_modal_body_component_without_wrappers():
    import json

    adapter_dir = FRONTEND_SRC / 'adapter'
    for name in ('entryFlows.ts', 'exportFlows.ts', 'schemeFlows.ts', 'schemeState.ts'):
        assert 'mountVue' not in (adapter_dir / name).read_text('utf-8'), name

    script = r"""
const path = require('node:path');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);

const calls = [];
const makeScheme = (id, name) => ({
  id,
  name,
  package_id: 'org.test',
  package_version: '1.0.0',
  revision_id: 'r1',
  is_default: id === 's1',
  default_payee_id: '',
  profile_payee_mappings: {},
  settings_baseline: { 'print.numbering': true },
  requirements: { payment_screenshot: false },
  requirements_baseline: { payment_screenshot: false },
  definition: {
    manifest: { name, description: '说明' },
    scheme: {
      titles: [{ id: 't1', name: '大学', short_name: '大学' }],
      settings: { 'print.numbering': { editable: true } },
      default_outputs: ['doc1'],
    },
    effective_settings: { 'print.numbering': true },
    materials: [{ id: 'invoice', label: '发票', min_count: 1 }],
    outputs: [
      { id: 'doc1', label: '报销单', type: 'docx', payee_mode: 'single', default_selected: true },
      { id: 'pdf1', label: '材料 PDF', type: 'pdf_bundle', payee_mode: 'none' },
    ],
    rules: [],
    fields: [
      { id: 'reason', label: '事由', type: 'text', scope: 'entry' },
      { id: 'bnote', label: '批次备注', type: 'text', scope: 'batch' },
    ],
  },
  settings_descriptions: { 'print.numbering': { type: 'boolean', value: true, default: true } },
  settings_catalog: { 'print.numbering': { type: 'boolean', default: true, scopes: ['batch'] } },
});

const s1 = makeScheme('s1', '方案一');
let payeesList = [{ id: 'p1', name: '张三', account_number: '622200001234' }];

const ctx = createTsSandbox({
  crypto: require('node:crypto'),
  el: (tag, cls) => {
    const node = ctx.sandbox.document.createElement(tag);
    if (cls) node.className = cls;
    return node;
  },
  $: (sel, root = ctx.sandbox.document) => root.querySelector(sel),
  esc: (v) => String(v ?? ''),
  handleSecondaryLaunch: () => {},
  refreshEntries: async () => calls.push('refreshEntries'),
  refreshTitleOptions: async () => calls.push('refreshTitleOptions'),
  renderEntries: () => calls.push('renderEntries'),
  loadBatches: async () => {},
  toast: (msg, kind) => calls.push(['toast', msg, kind]),
  taskProgress: () => ({ update() {}, fraction() {}, cancelable() {}, close() {} }),
  profileState: {},
  preferenceState: {},
  TITLE_CLASS: {},
  TITLE_SHORT: {},
  MULTI_CLAIMANT_KEY: 'multi',
  Api: {
    listSchemes: async () => [s1],
    materialRequirements: async () => ({}),
    paymentAiSettings: async () => ({ enabled: false, available: false }),
    schemeDetails: async () => s1,
    getFormDescription: async (scope, ownerId) => ({
      scheme_id: 's1',
      version: 1,
      revision_id: 'r1',
      fields: [{ id: 'reason', label: '事由', type: 'text', scope }],
      values: { reason: '初始' },
    }),
    saveExtensionValues: async (scope, ownerId, values) => calls.push(['saveExtensionValues', scope, ownerId, values]),
    batchSaveExtensionValues: async (ids, fieldId, value) => calls.push(['batchSaveExtensionValues', ids, fieldId, value]),
    listPayees: async () => payeesList,
    listProfiles: async () => [{ id: 'c1', name: '李四' }],
    savePayee: async (id, values) => {
      calls.push(['savePayee', id, values.name]);
      payeesList = [...payeesList, { id: 'p2', name: values.name, account_number: '' }];
      return { id: 'p2', ...values };
    },
    getEntry: async (id) => ({
      id,
      invoice_no: '001',
      scheme_id: 's1',
      scheme_revision_id: 'r1',
      batches: [{ id: 'b1', name: '批次一' }],
      adapter: { scheme_name: '方案一', definition: s1.definition },
      material_roles: [],
      attachments: [],
    }),
    getBatch: async (id) => ({ id, name: '批次一', entry_ids: ['e1'], default_scheme_id: 's1', default_revision_id: 'r1', payee_mappings: {}, output_settings: {} }),
    previewRebind: async (ids, schemeId) => {
      calls.push(['previewRebind', ids, schemeId]);
      return { preview_id: 'reb-1', ok: true, diagnostics: [], entries: [] };
    },
    applyRebind: async (previewId, opId) => calls.push(['applyRebind', previewId, Boolean(opId), modalRoot.querySelector('.modal-body[aria-busy="true"]') !== null]),
    adapterOperationStatus: async () => null,
    cancelAdapterOperation: async () => {},
    printComponentStatus: async () => ({ available: true, ipc_versions: [2], renderers: ['docx'], pdf_features: [] }),
    previewExport: async (ids, outputs) => {
      calls.push(['previewExport', ids, outputs]);
      return { plan_id: 'exp-1', ok: true, diagnostics: [], groups: [] };
    },
    cancelExport: async () => {},
    runExport: async () => ({ status: 'completed', job_id: 'job-1' }),
    getExportProgress: async () => null,
    listExportJobs: async () => [{ id: 'job-1', status: 'completed', created_at: '2026-12-18T10:00:00', files: [], diagnostics: [] }],
    updateScheme: async (id, rev, payload) => {
      calls.push(['updateScheme', id, rev, payload]);
      return { current_revision_id: 'r2' };
    },
    copyScheme: async (id, name) => {
      calls.push(['copyScheme', id, name]);
      return { id: 's2', name };
    },
    exportAdapter: async (id, values) => {
      calls.push(['exportAdapter', id, values]);
      return { path: '/tmp/out.zip' };
    },
    openPath: async (p) => calls.push(['openPath', p]),
    schemeRevisionHistory: async () => [{ revision_id: 'r1', created_at: '2026-12-18T09:00:00' }, { revision_id: 'r0', created_at: '2026-12-17T09:00:00' }],
    rollbackScheme: async (id, targetRev) => calls.push(['rollbackScheme', id, targetRev]),
    inspectAdapter: async () => ({
      preview_id: 'imp-1',
      manifest: { name: '新包', package_id: 'org.test', package_version: '2.0.0' },
      diagnostics: [],
      conflicts: {},
    }),
    installAdapter: async (previewId, options) => {
      calls.push(['installAdapter', previewId, options]);
      return { id: 's3' };
    },
  },
});

const modalRoot = ctx.sandbox.document.getElementById('modalRoot');
ctx.sandbox.Element.prototype.scrollIntoView = () => {};
const modalMod = ctx.loadSubModule(path.join(FRONTEND_SRC, 'workspace/modal.ts'));
ctx.sandbox.modal = modalMod.modal;
ctx.sandbox.mkBtn = modalMod.mkBtn;
ctx.sandbox.openOnce = modalMod.openOnce;
ctx.sandbox.confirmDialog = modalMod.confirmDialog;

ctx.loadTsFile(path.join(FRONTEND_SRC, 'adapter-ui.ts'));
const A = ctx.run('AdapterUI');

const flush = async () => {
  await new Promise((r) => setTimeout(r, 15));
  await ctx.sandbox.Vue.nextTick();
};
const topMask = () => [...modalRoot.querySelectorAll('.modal-mask')].pop();
const clickFoot = (mask, label) => {
  const btn = [...mask.querySelectorAll('.modal-foot button')].find((b) => b.textContent.includes(label));
  if (!btn) throw new Error(`Missing footer button: ${label}`);
  btn.click();
};

(async () => {
  // 1. editFields: no extra wrapper, saves edited value
  await A.editFields('entry', 'e1');
  const efMask = topMask();
  const efHasDirectForm = efMask.querySelector('.modal-body > .schema-form') !== null;
  const efInput = efMask.querySelector('input');
  efInput.value = '出差报销';
  efInput.dispatchEvent(new ctx.sandbox.Event('input', { bubbles: true }));
  clickFoot(efMask, '保存');
  await flush();

  // 2. payees + editPayee: .payees-dialog preserved, footer creates payee and reloads PayeesDialog
  const payeesPromise = A.payees('s1');
  await flush();
  const payeesMask = topMask();
  const payeesHasShell = payeesMask.querySelector('.modal-body > .settings-shell.payees-dialog') !== null;
  clickFoot(payeesMask, '新建收款对象');
  await flush();
  const peMask = topMask();
  const peInput = peMask.querySelector('input');
  peInput.value = '王五';
  peInput.dispatchEvent(new ctx.sandbox.Event('input', { bubbles: true }));
  clickFoot(peMask, '保存');
  await flush();
  const payeesReloadedCount = payeesMask.querySelectorAll('.settings-row .btn').length;
  clickFoot(payeesMask, '完成');
  await payeesPromise;

  // 3. rebind + operation: preview & apply via getBodyComponent
  await A.rebind(['e1']);
  await flush();
  const rebMask = topMask();
  clickFoot(rebMask, '预览变化');
  await flush();
  clickFoot(rebMask, '应用到这些条目');
  await flush();

  // 4. batchFill + batchFields
  await A.batchFill(['e1']);
  const bfMask = topMask();
  const bfInput = bfMask.querySelector('[data-batch-control] input');
  bfInput.value = '批量值';
  bfInput.dispatchEvent(new ctx.sandbox.Event('input', { bubbles: true }));
  clickFoot(bfMask, '保存到所选条目');
  await flush();

  await A.batchFields('b1');
  clickFoot(topMask(), '完成');
  await flush();

  // 5. print -> jobs: .export-dialog preserved, footer runs export and opens ExportJobsDialog
  const printPromise = A.print(['e1']);
  await flush();
  const printMask = topMask();
  const printHasShell = printMask.querySelector('.modal-body > .settings-shell.export-dialog') !== null;
  clickFoot(printMask, '生成');
  await flush();
  const jobsMask = topMask();
  const jobsHasShell = jobsMask.querySelector('.modal-body > .settings-shell') !== null;
  clickFoot(jobsMask, '完成');
  await printPromise;

  // 6. openSettings + copy + export + history + importPackage
  const settingsPromise = A.openSettings();
  await flush();
  const setMask = topMask();
  const schemeHasSingleShell = setMask.querySelector('.modal-body > .settings-shell.scheme-page') !== null;
  const sw = setMask.querySelector('input[role="switch"]');
  sw.checked = false;
  sw.dispatchEvent(new ctx.sandbox.Event('change', { bubbles: true }));
  await ctx.sandbox.Vue.nextTick();
  clickFoot(setMask, '保存');
  await flush();

  const schemeBtns = [...setMask.querySelectorAll('.scheme-actions button')];
  schemeBtns.find((b) => b.textContent.trim() === '复制方案').click();
  await flush();
  const copyMask = topMask();
  copyMask.querySelector('[data-copy-name]').value = '复制测试';
  copyMask.querySelector('[data-copy-name]').dispatchEvent(new ctx.sandbox.Event('input', { bubbles: true }));
  clickFoot(copyMask, '复制');
  await flush();

  schemeBtns.find((b) => b.textContent.trim() === '导出方案').click();
  await flush();
  clickFoot(topMask(), '导出');
  await flush();

  schemeBtns.find((b) => b.textContent.trim() === '历史版本').click();
  await flush();
  const histMask = topMask();
  const histHasShell = histMask.querySelector('.modal-body > .settings-shell') !== null;
  histMask.querySelector('.settings-block button').click();
  await flush();
  const confirmMask = topMask();
  clickFoot(confirmMask, '回到此版本');
  await flush();

  clickFoot(setMask, '关闭');
  await settingsPromise;

  const impPromise = A.importPackage('/tmp/test.zip');
  await flush();
  clickFoot(topMask(), '安装方案');
  await impPromise;

  console.log(JSON.stringify({
    efHasDirectForm,
    payeesHasShell,
    payeesReloadedCount,
    printHasShell,
    jobsHasShell,
    schemeHasSingleShell,
    histHasShell,
    remainingModals: modalRoot.querySelectorAll('.modal-mask').length,
    calls,
  }));
})().catch((e) => { console.error(e); process.exitCode = 1; });
"""
    out = json.loads(run_node_script(script).stdout)
    assert out['efHasDirectForm'] is True
    assert out['payeesHasShell'] is True
    assert out['payeesReloadedCount'] == 4  # 2 payees * (编辑 + 删除)
    assert out['printHasShell'] is True
    assert out['jobsHasShell'] is True
    assert out['schemeHasSingleShell'] is True
    assert out['histHasShell'] is True
    assert out['remainingModals'] == 0
    assert ['saveExtensionValues', 'entry', 'e1', {'reason': '出差报销'}] in out['calls']
    assert ['savePayee', None, '王五'] in out['calls']
    assert ['previewRebind', ['e1'], 's1'] in out['calls']
    assert ['applyRebind', 'reb-1', True, True] in out['calls']
    assert ['batchSaveExtensionValues', ['e1'], 'reason', '批量值'] in out['calls']
    assert ['previewExport', ['e1'], ['doc1']] in out['calls']
    assert ['updateScheme', 's1', 'r1', {'settings': {'print.numbering': False}, 'clear': []}] in out['calls']
    assert ['copyScheme', 's1', '复制测试'] in out['calls']
    assert ['exportAdapter', 's1', {'package_id': 'org.test', 'name': '方案一', 'author': '', 'description': '说明'}] in out['calls']
    assert ['rollbackScheme', 's1', 'r0'] in out['calls']
    assert ['installAdapter', 'imp-1', {'mode': 'install', 'scheme_id': 's1', 'resolutions': {}}] in out['calls']
