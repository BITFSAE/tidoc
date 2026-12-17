"""Real frontend source integration without browser automation or synthetic pages."""
import re
from pathlib import Path

from tidoc.api import Api
from tests.frontend_helper import FRONTEND_SRC, WEB_DIR, run_node_script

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
    css=(WEB/'styles.css').read_text('utf-8')
    # .form-row 自带 display:flex，会盖过 hidden 属性；条件字段和账户类型联动都靠 hidden。
    assert '.form-row[hidden]' in css
    source=(FRONTEND_SRC/'schema-form.ts').read_text('utf-8')
    assert "el('small', 'field-help')" in source
    assert "el('small', 'hint')" not in source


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
    css=(WEB/'styles.css').read_text('utf-8')
    z=lambda selector:int(re.search(re.escape(selector)+r'\s*\{[^}]*?z-index:\s*(\d+)',css).group(1))
    assert z('.fast-tooltip')>z('.select-menu')>z('.entry-context-menu')
    select=(FRONTEND_SRC/'select.ts').read_text('utf-8')
    assert 'MENU_Z = 400' in select and z('.select-menu')==400
    menu=select.split('function renderMenu(',1)[1].split('function openMenu(',1)[0]
    assert 'title=' not in menu and 'data-tooltip-overflow' in menu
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
    """在 Node 里加载真实的 adapter-ui.ts（不需要 DOM），把 payload 交给 script，返回它打印的 JSON。"""
    import json

    harness=r"""
const path=require('node:path');
const {createTsSandbox,FRONTEND_SRC}=require(process.argv[1]);
const ctx=createTsSandbox({
  esc:value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
});
ctx.loadTsFile(path.join(FRONTEND_SRC,'adapter-ui.ts'));
const logic=ctx.loadSubModule(path.join(FRONTEND_SRC,'adapter/logic.ts'));
const A={...ctx.run('AdapterUI'),diagnosticsMarkup:logic.diagnosticsMarkup,exportNameMarkup:logic.exportNameMarkup};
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
console.log(JSON.stringify({many:A.exportNameMarkup(groups),single:A.exportNameMarkup([groups[1]]),typed:A.exportNameMarkup([groups[1]],{two:'我的"名称"'},new Set(['two'])),notes:A.diagnosticsMarkup(warning)}));
""",{})
    assert out['many'].count('data-output-name=')==2
    assert '材料&lt;&amp;&gt;' in out['many'] and '.docx' in out['many']
    assert '示例&lt;大学&gt; · 张&lt;三&gt;' in out['many'] and '单位' in out['many']
    assert 'export-name-label' not in out['single'] and 'value="无账号"' in out['single']
    assert 'value="我的&quot;名称&quot;"' in out['typed'] and 'aria-invalid="true"' in out['typed']
    assert 'aria-invalid' not in out['single']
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
    css=(WEB/'styles.css').read_text('utf-8')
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
    css=(WEB/'styles.css').read_text('utf-8')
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
State.groupBy = 'none';
assert.ok(renderTestCard(entry).querySelector('.entry-title-dot'));
State.activeTitle = '示例';
assert.equal(renderTestCard(entry).querySelector('.entry-title-dot'), null);
State.activeTitle = '';
State.groupBy = 'title';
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
    adapter_ui = (FRONTEND_SRC / 'adapter-ui.ts').read_text('utf-8')
    setup_dialog = (FRONTEND_SRC / 'adapter/SetupChoiceDialog.vue').read_text('utf-8')
    startup_ts = (FRONTEND_SRC / 'workspace/startup.ts').read_text('utf-8')
    assert "['org.bitfsae.reimbursement', 'org.tidoc.generic']" in setup_dialog
    assert 'async function maybePromptBitfsaeRecovery(' in adapter_ui
    assert 'Api.restoreDefaultBitfsaeScheme()' in adapter_ui
    assert 'Api.dismissBitfsaeSchemeRecovery(' in adapter_ui
    assert 'AdapterUI.maybePromptBitfsaeRecovery(data.scheme_recovery)' in startup_ts
