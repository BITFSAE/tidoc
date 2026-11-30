"""Real API flows, independent revisions and material requirements with local fixtures."""
from decimal import Decimal
from pathlib import Path
import json
import pytest

from tidoc.api import Api
from tidoc.engine import ParsedInvoice,RecognitionContext,check_invoice
from tidoc.engine.parser import _parse_invoice_text,parse_xml


def setup_api(tmp_path,package='org.tidoc.generic'):
    api=Api(tmp_path)
    scheme=next(s for s in api.adapters.list_schemes() if s['package_id']==package)
    assert api.complete_adapter_setup(scheme['id'])['ok']
    return api


def test_first_choice_gates_import_and_preserves_empty_titles(tmp_path):
    api=Api(tmp_path)
    claimant=api.create_profile('测试人员','')['data']
    assert api.adapter_setup_state()['data']['needs_selection']
    assert api.create_entry(claimant['id'])['ok'] is False
    assert api.title_profiles()['data']['profiles']==[]
    api.complete_adapter_setup(api.adapters.default_binding()[0])
    entry=api.create_entry(claimant['id'])['data']
    assert entry['scheme_revision_id']
    assert entry['title']==''
    assert entry['completeness']['status']=='draft'
    assert Api(tmp_path).adapter_setup_state()['data']['ready']


def test_api_instances_do_not_share_title_settings_or_historical_policy(tmp_path):
    first=setup_api(tmp_path/'first')
    second=setup_api(tmp_path/'second')
    first.set_title_profiles([{'name':'甲单位','tax_id':'AAA'}])
    second.set_title_profiles([{'name':'乙单位','tax_id':'BBB'}])
    claimant=first.create_profile('材料归属人','')['data']
    entry_id=first.entries.create(claimant['id'],parsed=ParsedInvoice(buyer_name='甲单位',buyer_tax_id='AAA',total=Decimal('0'),source='xml'))
    revision=first.entries.get(entry_id)['scheme_revision_id']
    first.set_title_profiles([{'name':'丙单位','tax_id':'CCC'}])
    assert first.entries.get(entry_id)['scheme_revision_id']==revision
    parsed=ParsedInvoice(buyer_name='甲单位',buyer_tax_id='AAA',total=Decimal('0'))
    assert '不在' not in check_invoice(parsed,context=first.entries.policy_context(entry_id)).message
    assert '不在' in check_invoice(parsed,context=second._policy_context()).message
    first.db.close();second.db.close()


def test_explicit_recognition_context_changes_ambiguous_pdf_candidates():
    text='名称:\n甲研究所\n名称:\n乙公司\n¥10.00'
    first=RecognitionContext(({'id':'a','name':'甲研究所','tax_id':''},))
    second=RecognitionContext(({'id':'b','name':'乙公司','tax_id':''},))
    assert _parse_invoice_text(text,context=first).buyer_name=='甲研究所'
    assert _parse_invoice_text(text,context=second).buyer_name=='乙公司'
    assert first.fingerprint!=second.fingerprint


def test_xml_missing_zero_negative_and_precise_amounts(tmp_path):
    api=setup_api(tmp_path/'db')
    claimant=api.create_profile('测试人员','')['data']
    for index,value in enumerate(('', '0.00', '-12.30','12.3456')):
        path=tmp_path/f'{index}.xml'
        path.write_text(f'<root><EIid>{index}</EIid><BuyerName>虚构单位</BuyerName><TotalTax-includedAmount>{value}</TotalTax-includedAmount></root>','utf-8')
        parsed=parse_xml(path)
        eid=api.entries.create(claimant['id'],parsed=parsed)
        entry=api.entries.get(eid)
        assert entry['total']==value
        assert entry['fields']['paid_amount']['current']==value
    api.db.close()


def test_default_switch_does_not_rescan_existing_entries(tmp_path,monkeypatch):
    api=setup_api(tmp_path)
    person=api.create_profile('测试人员','')['data']
    existing=api.entries.create(person['id'])
    old=api.entries.get(existing)
    def forbidden(*args,**kwargs):raise AssertionError('default change scanned existing entries')
    monkeypatch.setattr(api.entries,'recompute_status',forbidden)
    alternative=next(s for s in api.adapters.list_schemes() if not s['is_default'])
    assert api.set_default_scheme(alternative['id'])['ok']
    assert api.entries.get(existing)['scheme_revision_id']==old['scheme_revision_id']


def test_payment_ai_opt_in_is_global_not_inherited_from_scheme(tmp_path, monkeypatch):
    from tests.conftest import enable_payment_ai, payment_result
    api = setup_api(tmp_path/'data')
    person = api.create_profile('测试人员', '')['data']
    scheme = api.adapters.get_scheme()
    api.adapters.update_scheme_settings(scheme['id'], scheme['current_revision_id'], {'assist.payment_ocr': 'local'})
    old = api.entries.create(person['id'], parsed=ParsedInvoice(total=Decimal('10.00')))
    assert not api._payment_ai_enabled()
    enable_payment_ai(api)
    scheme = api.adapters.get_scheme()
    api.adapters.update_scheme_settings(scheme['id'], scheme['current_revision_id'], {'assist.payment_ocr': 'manual'})
    new = api.entries.create(person['id'], parsed=ParsedInvoice(total=Decimal('10.00')))
    calls = []
    def recognize(path):
        calls.append(path)
        return payment_result('10.00')
    monkeypatch.setattr(api, '_payment_ai_cached', recognize)
    for eid in (old, new):
        image = tmp_path/(eid+'.png'); image.write_bytes(b'fixture')
        api.add_attachment(eid, str(image), 'payment_screenshot')
    assert len(calls) == 2
    assert api.recognition_preview([old, new])['data']['payment']['pending'] == 0
    # 关闭的只是添加时自动识别；Key 还在，「云识别」仍可手动识别。
    assert api.save_payment_ai_settings({'enabled': False})['ok']
    assert api.recognition_preview([old, new])['data']['payment']['enabled']
    assert api.save_payment_ai_settings({}, clear_key=True)['ok']
    assert not api.recognition_preview([old, new])['data']['payment']['enabled']
    api.db.close()


def test_real_lab_conditional_role_fields_and_reclassification(tmp_path):
    api=setup_api(tmp_path/'data')
    source=Path(__file__).resolve().parents[1]/'examples/adapters/lab'
    preview=api.inspect_adapter(str(source))
    assert preview['ok'],preview
    scheme=api.install_adapter((preview.get('data') or preview)['preview_id'])['data']
    api.set_default_scheme(scheme['id'])
    claimant=api.create_profile('虚构人员','')['data']
    eid=api.entries.create(claimant['id'],parsed=ParsedInvoice(total=Decimal('1200'),source='xml',invoice_no='LAB-1'))
    invoice=tmp_path/'invoice.xml';invoice.write_text('<invoice/>','utf-8')
    api.attachments.add(eid,invoice,'invoice_xml')
    entry=api.entries.get(eid)
    assert any(d['code']=='RULE_CONDITION_PENDING' for d in entry['diagnostics'])
    form=api.get_form_description('entry',eid)['data']
    assert api.save_extension_values('entry',eid,{'purpose':'equipment'},expected_version=form['version'])['ok']
    entry=api.entries.get(eid)
    assert any('审批' in d['message'] for d in entry['diagnostics'])
    approval=next(r for r in entry['material_roles'] if 'approval' in r['id'])
    from pypdf import PdfWriter
    document=tmp_path/'approval.pdf';writer=PdfWriter();writer.add_blank_page(300,300);writer.write(document)
    result=api.add_attachment(eid,str(document),'other',options={'role_id':approval['id']})
    assert result['ok'],result
    att=result['data']
    assert api.entries.get(eid)['completeness']['ready']
    assert api.reclassify_attachment(att['id'],'other')['ok']
    assert not api.entries.get(eid)['completeness']['ready']
    assert api.entries.get(eid)['extension_history'][-1]['kind']=='material'
    assert api.delete_attachment(att['id'])['ok']
    api.db.close()


def test_live_form_preview_uses_real_entry_context_and_never_saves(tmp_path):
    import shutil
    source=Path(__file__).resolve().parents[1]/'examples/adapters/lab'
    package=tmp_path/'lab-preview';shutil.copytree(source,package)
    fields_path=package/'fields.json';data=json.loads(fields_path.read_text('utf-8'))
    data['fields'].append({'id':'trigger','scope':'entry','label':'显示开关','type':'text',
        'required_at':[],'presentation':'visible','sensitive':False,'transfer':'include'})
    purpose=next(field for field in data['fields'] if field['id']=='purpose')
    purpose['visible_when']={'all':[
        {'field':'entry.fields.trigger','op':'eq','value':'yes'},
        {'field':'invoice.paid_amount','op':'gte','value':'4.00'}]}
    fields_path.write_text(json.dumps(data,ensure_ascii=False),'utf-8')
    api=setup_api(tmp_path/'data')
    result=api.inspect_adapter(str(package));assert result['ok'],result
    scheme=api.install_adapter((result.get('data') or result)['preview_id'])['data']
    api.set_default_scheme(scheme['id'])
    claimant=api.create_profile('预览人员','')['data']
    entry_id=api.entries.create(claimant['id'],parsed=ParsedInvoice(total=Decimal('10.00'),source='xml'))
    api.update_field(entry_id,'paid_amount','5.00')
    form=api.adapters.get_form_description('entry',entry_id)
    api.adapters.save_extension_values('entry',entry_id,{'trigger':'yes'},expected_version=form['version'])
    before=api.adapters.get_form_description('entry',entry_id)
    assert next(field for field in before['fields'] if field['id']=='purpose')['visible'] is True
    preview=api.adapters.preview_form_description('entry',entry_id,{'trigger':'no','purpose':'equipment'})
    purpose=next(field for field in preview['fields'] if field['id']=='purpose')
    assert purpose['visible'] is False
    assert purpose['value']=='equipment'
    assert api.adapters.get_form_description('entry',entry_id)['values']==before['values']
    export_preview=api.adapters.preview_form_description('export','export-preview',{},scheme['id'])
    assert export_preview['scope']=='export'
    with pytest.raises(ValueError):
        api.adapters.preview_form_description('entry',entry_id,{'purpose':'not-an-option'})
    assert api.adapters.get_form_description('entry',entry_id)['values']==before['values']
    api.db.close()


def test_historical_batch_form_can_save_against_explicit_revision(tmp_path):
    api=setup_api(tmp_path/'data')
    source=Path(__file__).resolve().parents[1]/'examples/adapters/lab'
    result=api.inspect_adapter(str(source));assert result['ok'],result
    scheme=api.install_adapter((result.get('data') or result)['preview_id'])['data']
    api.set_default_scheme(scheme['id'])
    old_revision=scheme['current_revision_id']
    claimant=api.create_profile('历史修订人员','')['data']
    entry_id=api.entries.create(claimant['id'],parsed=ParsedInvoice(total=Decimal('5.00'),source='xml'))
    batch=api.batches.create('历史批次')
    current=api.adapters.get_scheme(scheme['id'])
    updated_scheme=api.adapters.update_scheme_settings(scheme['id'],current['current_revision_id'],{'profile.reviewer_required':True})
    noncurrent_entry_form=api.adapters.get_form_description('entry',entry_id,scheme['id'],updated_scheme['current_revision_id'])
    with pytest.raises(ValueError):
        api.adapters.save_extension_values('entry',entry_id,{'purpose':'equipment'},scheme['id'],
            noncurrent_entry_form['version'],revision_id=updated_scheme['current_revision_id'])
    historical=api.adapters.get_form_description('batch',batch['id'],scheme['id'],old_revision)
    saved=api.adapters.save_extension_values('batch',batch['id'],{'project_code':'OLD-REV'},
        scheme['id'],historical['version'],revision_id=old_revision)
    assert saved['values']['project_code']=='OLD-REV'
    assert saved['revision_id']==old_revision
    assert api.batches.get(batch['id'])['default_revision_id']==old_revision
    with pytest.raises(ValueError):
        api.adapters.save_extension_values('batch',batch['id'],{'project_code':'BAD'},
            scheme['id'],historical['version']+'stale',revision_id=old_revision)
    api.db.close()


def test_batch_output_settings_validate_persist_and_check_revision_constraints(tmp_path):
    api=setup_api(tmp_path/'data')
    batch=api.batches.create('输出设置')
    current=api.batches.get(batch['id'])
    updated=api.adapters.update_batch_output_settings(batch['id'],{'print.numbering':False},current['updated_at'])
    assert updated['output_settings']=={'print.numbering':False}
    assert api.batches.get(batch['id'])['output_settings']=={'print.numbering':False}
    payee=api.adapters.save_payee(values={'name':'历史收款人','personnel_id':'00021'})
    api.adapters.payees.set_batch(batch['id'],batch['default_scheme_id'],payee['id'])
    assert api.batches.get(batch['id'])['payee_mappings'][batch['default_scheme_id']]['personnel_id']=='00021'
    with pytest.raises(ValueError):
        api.adapters.update_batch_output_settings(batch['id'],{'transfer.include_notes':False})
    with pytest.raises(ValueError):
        api.adapters.update_batch_output_settings(batch['id'],{'print.numbering':True},current['updated_at'])
    import shutil
    fixed_package=tmp_path/'fixed-setting';shutil.copytree(
        Path(__file__).resolve().parents[1]/'examples/adapters/minimal',fixed_package)
    manifest_path=fixed_package/'manifest.json';manifest=json.loads(manifest_path.read_text('utf-8'))
    manifest['package_id']='org.tidoc.test.fixed-batch-output';manifest_path.write_text(json.dumps(manifest),'utf-8')
    scheme_path=fixed_package/'scheme.json';scheme=json.loads(scheme_path.read_text('utf-8'))
    scheme['settings']={'print.numbering':{'fixed':True,'editable':False,'presentation':'visible'}}
    scheme_path.write_text(json.dumps(scheme),'utf-8')
    inspected=api.inspect_adapter(str(fixed_package));assert inspected['ok'],inspected
    fixed=api.install_adapter((inspected.get('data') or inspected)['preview_id'])['data']
    api.batches.set_default_binding(batch['id'],fixed['id'],fixed['current_revision_id'])
    with pytest.raises(ValueError):
        api.adapters.update_batch_output_settings(batch['id'],{'print.numbering':False})
    api.db.close()


def test_payment_recognition_defaults_to_manual(tmp_path):
    api=setup_api(tmp_path/'data')
    for scheme in api.adapters.list_schemes():
        assert scheme['definition']['effective_settings']['assist.payment_ocr']=='manual'
    assert api._payment_ai_enabled() is False
    api.db.close()


def test_update_scheme_saves_titles_requirements_and_settings_as_one_revision(tmp_path):
    api=setup_api(tmp_path/'data')
    scheme=api.scheme_details()['data']
    before=len(scheme['revision_history'])
    result=api.update_scheme(scheme['id'],scheme['current_revision_id'],{
        'titles':[{'name':'甲单位','tax_id':'111'},{'name':'乙单位','tax_id':'222'}],
        'material_requirements':{'payment_screenshot':True,'paid_amount':True},
        'settings':{'print.numbering':False},
        'clear':[],
    })
    assert result['ok'],result
    saved=api.scheme_details(scheme['id'])['data']
    assert len(saved['revision_history'])==before+1
    assert [t['name'] for t in saved['definition']['scheme']['titles']]==['甲单位','乙单位']
    assert saved['requirements']['payment_screenshot'] and saved['requirements']['paid_amount']
    assert not saved['requirements']['inspection_pdf']
    assert saved['definition']['effective_settings']['print.numbering'] is False
    # 恢复默认所需的包基线不受本地修改影响。
    assert saved['titles_baseline']==scheme['definition']['scheme']['titles']
    assert saved['requirements_baseline']==scheme['requirements']
    api.db.close()


def test_update_scheme_clears_default_title_when_that_title_is_removed(tmp_path):
    api=setup_api(tmp_path/'data')
    scheme=api.scheme_details()['data']
    first=api.update_scheme(scheme['id'],scheme['current_revision_id'],{'titles':[{'name':'甲单位','tax_id':'111'},{'name':'乙单位','tax_id':'222'}]})['data']
    jia=next(t['id'] for t in first['definition']['scheme']['titles'] if t['name']=='甲单位')
    second=api.update_scheme(first['id'],first['current_revision_id'],{'settings':{'entry.default_title_id':jia}})['data']
    assert second['definition']['effective_settings']['entry.default_title_id']==jia
    # 同一次保存里移除甲单位：默认抬头一并清空，而不是留下无效引用。
    third=api.update_scheme(second['id'],second['current_revision_id'],{'titles':[{'name':'乙单位','tax_id':'222'}]})
    assert third['ok'],third
    assert third['data']['definition']['effective_settings']['entry.default_title_id'] is None
    assert api.update_scheme(second['id'],second['current_revision_id'],{'bogus':1})['ok'] is False
    # 旧修订号保存会被拒绝，避免覆盖别处的修改。
    stale=api.update_scheme(second['id'],second['current_revision_id'],{'settings':{'print.numbering':False}})
    assert stale['ok'] is False
    api.db.close()


def test_entry_material_roles_hide_injected_roles_the_package_does_not_declare(tmp_path):
    api=setup_api(tmp_path/'data')
    source=Path(__file__).resolve().parents[1]/'examples/adapters/minimal'
    preview=api.inspect_adapter(str(source))
    assert preview['ok'],preview
    scheme=api.install_adapter((preview.get('data') or preview)['preview_id'])['data']
    api.set_default_scheme(scheme['id'])
    claimant=api.create_profile('虚构人员','')['data']
    entry=api.create_entry(claimant['id'])['data']
    roles={role['id'] for role in api.entries.get(entry['id'])['material_roles']}
    listed={item['id']:item for item in api.entries.list()}[entry['id']]
    assert roles=={'invoice'}
    assert {role['id'] for role in listed['material_roles']}=={'invoice'}
    details=api.scheme_details(scheme['id'])['data']
    assert details['definition']['declared_materials']==['invoice']
    api.db.close()


def test_set_profile_and_set_profiles_recompute_status_and_batch_stats(tmp_path, monkeypatch):
    api = setup_api(tmp_path / 'data')
    scheme = api.scheme_details()['data']
    updated = api.update_scheme(
        scheme['id'],
        scheme['current_revision_id'],
        {
            'material_requirements': {
                'payment_screenshot': False,
                'physical_image': False,
                'inspection_pdf': False,
                'paid_amount': False,
            },
            'settings': {'profile.reviewer_required': True},
        },
    )
    assert updated['ok'], updated
    with_rev = api.create_profile('有审核人', '王老师')['data']
    no_rev = api.profiles.create('无审核人', '')
    xml = tmp_path / 'inv.xml'
    xml.write_text('<root><EIid>INV-1</EIid><TotalTax-includedAmount>10.00</TotalTax-includedAmount></root>', 'utf-8')
    e1 = api.create_entry(with_rev['id'], xml_path=str(xml))['data']['id']
    xml2 = tmp_path / 'inv2.xml'
    xml2.write_text('<root><EIid>INV-2</EIid><TotalTax-includedAmount>20.00</TotalTax-includedAmount></root>', 'utf-8')
    e2 = api.create_entry(with_rev['id'], xml_path=str(xml2))['data']['id']
    batch = api.batches.create('审核人统计测试', entry_ids=[e1, e2])

    assert {row['id'] for row in api.entries.list(status='complete')} == {e1, e2}
    assert api.batches.get(batch['id'])['stats']['incomplete'] == 0

    switched = api.entries.set_profile(e1, no_rev['id'])
    assert switched['status'] == 'partial'
    assert {row['id'] for row in api.entries.list(status='partial')} == {e1}
    assert {row['id'] for row in api.entries.list(status='complete')} == {e2}
    assert api.batches.get(batch['id'])['stats']['incomplete'] == 1

    restored = api.entries.set_profile(e1, with_rev['id'])
    assert restored['status'] == 'complete'
    assert api.batches.get(batch['id'])['stats']['incomplete'] == 0

    assert api.entries.set_profiles([e1, e2], no_rev['id']) == 2
    assert {row['id'] for row in api.entries.list(status='partial')} == {e1, e2}
    assert api.batches.get(batch['id'])['stats']['incomplete'] == 2

    # 事务失败时必须整体回滚，不能只改一部分条目的归属或状态。
    original_recompute = api.entries.recompute_status
    calls = 0

    def fail_on_second(entry_id, *, commit=True):
        nonlocal calls
        calls += 1
        if calls == 2:
            raise RuntimeError('重算失败')
        return original_recompute(entry_id, commit=commit)

    monkeypatch.setattr(api.entries, 'recompute_status', fail_on_second)
    with pytest.raises(RuntimeError, match='重算失败'):
        api.entries.set_profiles([e1, e2], with_rev['id'])
    assert api.entries.get(e1)['profile_id'] == no_rev['id']
    assert api.entries.get(e1)['status'] == 'partial'
    assert api.batches.get(batch['id'])['stats']['incomplete'] == 2

    monkeypatch.setattr(api.entries, 'recompute_status', original_recompute)
    assert api.entries.set_profiles([e1, e2], with_rev['id']) == 2
    assert {row['id'] for row in api.entries.list(status='complete')} == {e1, e2}
    assert api.batches.get(batch['id'])['stats']['incomplete'] == 0
    api.db.close()


def test_attachment_update_enforces_reclassify_rules_audit_and_rollback(tmp_path, monkeypatch):
    import shutil
    from PIL import Image
    from pypdf import PdfWriter

    source = tmp_path / 'lab-lock'
    shutil.copytree(Path(__file__).resolve().parents[1] / 'examples/adapters/lab', source)
    materials_path = source / 'materials.json'
    materials = json.loads(materials_path.read_text('utf-8'))
    for role in materials['roles']:
        if role['id'] == 'physical_image':
            role['reclassifiable'] = False
    materials_path.write_text(json.dumps(materials, ensure_ascii=False), 'utf-8')

    api = setup_api(tmp_path / 'data')
    preview = api.inspect_adapter(str(source))
    assert preview['ok'], preview
    scheme = api.install_adapter((preview.get('data') or preview)['preview_id'])['data']
    api.set_default_scheme(scheme['id'])
    claimant = api.create_profile('虚构人员', '审核人')['data']
    inv_pdf = tmp_path / 'invoice.pdf'
    writer = PdfWriter()
    writer.add_blank_page(300, 300)
    writer.write(inv_pdf)
    eid = api.entries.create(
        claimant['id'],
        parsed=ParsedInvoice(total=Decimal('100.00'), source='pdf', invoice_no='UPD-1'),
        scheme_id=scheme['id'],
        scheme_revision_id=scheme['current_revision_id'],
    )
    inv_att = api.attachments.add(eid, inv_pdf, 'invoice_pdf')

    # 1) invoice 角色不可通过 update 修改 type
    res = api.update_attachment(inv_att['id'], {'type': 'other'})
    assert res['ok'] is False and '发票材料不能改为其他角色' in res['error']
    assert api.attachments.get(inv_att['id'])['type'] == 'invoice_pdf'
    assert api.entries.get(eid)['extension_history'] == []

    # 2) reclassifiable=False 的材料不可通过 update 修改 type
    img1 = tmp_path / 'phys.png'
    Image.new('RGB', (40, 40), 'white').save(img1)
    locked_att = api.attachments.add(eid, img1, 'physical_image')
    with pytest.raises(ValueError, match='方案不允许调整此材料的角色'):
        api.attachments.update(locked_att['id'], att_type='other')
    assert api.attachments.get(locked_att['id'])['type'] == 'physical_image'
    assert api.entries.get(eid)['extension_history'] == []

    # 3) 允许重分类的材料通过 update 修改 type：只写一条 material 审计历史
    img2 = tmp_path / 'misc.png'
    Image.new('RGB', (40, 40), 'blue').save(img2)
    other_att = api.attachments.add(eid, img2, 'other')
    old_file = Path(other_att['abs_path'])
    updated = api.update_attachment(other_att['id'], {'type': 'payment_screenshot'})
    assert updated['ok'], updated
    assert updated['data']['type'] == 'payment_screenshot'
    assert updated['data']['role_id'] == 'payment_screenshot'
    history = [h for h in api.entries.get(eid)['extension_history'] if h['kind'] == 'material']
    assert len(history) == 1
    assert history[0]['field_id'] == other_att['id']
    assert json.loads(history[0]['old_value_json'])['role_id'] == 'other'
    assert json.loads(history[0]['new_value_json']) == {'role_id': 'payment_screenshot'}

    # 4) 同时换文件与类型时若审计/写库失败，文件与数据库和历史全部回滚
    img3 = tmp_path / 'replace.png'
    Image.new('RGB', (40, 40), 'green').save(img3)
    before_att = api.attachments.get(other_att['id'])
    before_bytes = Path(before_att['abs_path']).read_bytes()

    from tidoc.db.extensions import ExtensionRepo
    monkeypatch.setattr(
        ExtensionRepo,
        'record_history',
        lambda *args, **kwargs: (_ for _ in ()).throw(RuntimeError('审计写入失败')),
    )
    with pytest.raises(RuntimeError, match='审计写入失败'):
        api.attachments.update(other_att['id'], att_type='other', src_path=img3)
    after_fail = api.attachments.get(other_att['id'])
    assert after_fail['type'] == 'payment_screenshot'
    assert after_fail['stored_path'] == before_att['stored_path']
    assert Path(after_fail['abs_path']).read_bytes() == before_bytes
    assert [p for p in Path(after_fail['abs_path']).parent.iterdir() if p.is_file() and '附件_' in p.name] == []
    assert len([h for h in api.entries.get(eid)['extension_history'] if h['kind'] == 'material']) == 1

    # 恢复后正常同时换文件与类型：只多写一条审计历史，旧文件清理
    monkeypatch.undo()
    replaced = api.attachments.update(other_att['id'], att_type='other', src_path=img3)
    assert replaced['type'] == 'other' and replaced['role_id'] == 'other'
    assert not Path(before_att['abs_path']).exists()
    assert Path(replaced['abs_path']).read_bytes() == img3.read_bytes()
    assert len([h for h in api.entries.get(eid)['extension_history'] if h['kind'] == 'material']) == 2
    api.db.close()
