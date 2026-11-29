from __future__ import annotations

import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from tidoc.adapters.loader import load_package, pack_package, validate_package
from tidoc.adapters.models import FieldValidationError
from tidoc.adapters.policy import evaluate_condition, evaluate_policy, validate_field_value
from tidoc.adapters.resolver import resolve_definition, revision_hash

ROOT = Path(__file__).resolve().parents[1]


class AdapterPackageTests(unittest.TestCase):
    def test_all_example_packages_validate_and_have_fixtures(self):
        for name in ('generic', 'bitfsae', 'minimal', 'lab', 'club'):
            with self.subTest(name=name):
                path = ROOT / 'examples' / 'adapters' / name
                result = validate_package(path)
                self.assertTrue(result['ok'], result.get('errors'))
                fixture = ROOT / 'examples' / 'adapters' / 'fixtures' / f'{name}.json'
                self.assertTrue(fixture.is_file())
                sample = json.loads(fixture.read_text(encoding='utf-8'))
                definition = load_package(path).definition
                self.assertEqual(sample['expected']['entry_count'], len(sample['entries']))
                self.assertTrue(set(sample['expected']['outputs']) <= {o['id'] for o in definition['outputs']})

    def test_real_docx_templates_are_valid_containers(self):
        for name in ('generic', 'bitfsae', 'lab'):
            package = load_package(ROOT / 'examples' / 'adapters' / name)
            templates = [n for n in package.files if n.endswith('.docx')]
            self.assertTrue(templates, name)

    def test_hash_ignores_zip_order_and_timestamp(self):
        source = ROOT / 'examples' / 'adapters' / 'minimal'
        first = load_package(source)
        with tempfile.TemporaryDirectory() as tmp:
            packed = pack_package(source, Path(tmp) / 'one.tidoc-preset')
            second = load_package(packed)
        self.assertEqual(first.content_hash, second.content_hash)

    def test_every_example_template_renders_with_schema_valid_context(self):
        try:
            from jsonschema import Draft202012Validator
            from tidoc_print.context import build_export_context
            from tidoc_print.template_renderer import render_template
        except ImportError:
            self.skipTest('optional DOCX renderer is not installed')
        schema=json.loads((ROOT/'schemas/team-adapter/1/context.schema.json').read_text(encoding='utf-8'))
        validator=Draft202012Validator(schema)
        for name in ('generic','bitfsae','minimal','lab','club'):
            with self.subTest(name=name), tempfile.TemporaryDirectory() as tmp:
                package=load_package(ROOT/'examples/adapters'/name)
                title=next(iter(package.definition['scheme'].get('titles',[])),{})
                entry={'id':'fixture-entry','scheme_id':'fixture-scheme','scheme_revision_id':'fixture-revision',
                       'title_profile_id':title.get('id',''),'buyer_name':title.get('name','示例主体'),
                       'buyer_tax_id':title.get('tax_id',''),'title':title.get('name','示例主体'),
                       'invoice_no':'SAMPLE-001','invoice_date':'2026-10-05','seller':'示例供应商',
                       'total':'12.50','fields':{'paid_amount':{'current':'12.50'},'actual_item_name':{'current':'示例物资'}},
                       'items':[{'name':'示例物资','actual_name':'示例物资','product_name':'示例物资','unit':'件',
                                 'quantity':'1','total':'12.50','unit_price':'12.50'}],
                       'attachments':[],'profile_id':'sample-person','profile_name':'样例报账人',
                       'reviewer':'样例审核人','extension_values':{}}
                for field in package.definition['fields']:
                    if field['scope']=='entry':
                        entry['extension_values'][field['id']]=field.get('default','示例值')
                profile={'id':'sample-person','name':'样例报账人','reviewer':'样例审核人'}
                payee={'id':'sample-payee','name':'样例收款人','personnel_id':'000123','contact':'01000000000',
                       'bank_name':'示例银行','account_number':'0000000000001234','account_type':'personal_bank'}
                for output in package.definition['outputs']:
                    template=output.get('template')
                    if not template:continue
                    context=build_export_context([entry],package.definition,output,profiles={'sample-person':profile},
                        payee=payee if output.get('payee_mode')!='none' else None,
                        scheme={'id':'fixture-scheme','name':package.definition['manifest']['name']},
                        options={'document_date':'2026年10月6日'})
                    self.assertEqual([],list(validator.iter_errors(context)))
                    template_path=Path(tmp)/template
                    template_path.parent.mkdir(parents=True,exist_ok=True)
                    template_path.write_bytes(package.files[template])
                    result=Path(tmp)/(output['id']+'.docx')
                    render_template(template_path,context,result,definition=package.definition)
                    self.assertTrue(result.is_file() and result.stat().st_size>0)

    def test_archive_requires_checksum_index_but_source_directory_does_not(self):
        with tempfile.TemporaryDirectory() as tmp:
            archive=Path(tmp)/'without-checksums.zip'
            with zipfile.ZipFile(archive,'w') as z:
                for path in (ROOT/'examples/adapters/minimal').iterdir():
                    if path.is_file():z.write(path,path.name)
            result=validate_package(archive)
        self.assertFalse(result['ok'])
        self.assertIn('CHECKSUMS_REQUIRED',{e['code'] for e in result['errors']})

    def test_rejects_zip_traversal(self):
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp) / 'bad.zip'
            with zipfile.ZipFile(archive, 'w') as z:
                z.writestr('../manifest.json', '{}')
            result = validate_package(archive)
        self.assertFalse(result['ok'])
        self.assertIn('ARCHIVE_PATH_INVALID', {e['code'] for e in result['errors']})

    def test_rejects_unknown_schema_properties(self):
        with tempfile.TemporaryDirectory() as tmp:
            copy = Path(tmp) / 'pkg'
            import shutil
            shutil.copytree(ROOT / 'examples' / 'adapters' / 'minimal', copy)
            manifest = json.loads((copy / 'manifest.json').read_text('utf-8'))
            manifest['runtime_hook'] = 'bad'
            (copy / 'manifest.json').write_text(json.dumps(manifest),'utf-8')
            result = validate_package(copy)
        self.assertFalse(result['ok'])
        self.assertIn('SCHEMA_INVALID', {e['code'] for e in result['errors']})


class AdapterResolutionTests(unittest.TestCase):
    def test_canonical_revision_hash(self):
        d = {'manifest': {'package_id': 'x'}, 'effective_settings': {'n': 1}}
        self.assertEqual(revision_hash(d), revision_hash(dict(d)))
        changed = {**d, 'effective_settings': {'n': 2}}
        self.assertNotEqual(revision_hash(d), revision_hash(changed))

    def test_setting_override_type_is_strict(self):
        definition = load_package(ROOT / 'examples' / 'adapters' / 'generic').definition
        with self.assertRaises(ValueError):
            resolve_definition(definition, {'entry.default_paid_to_invoice': 'false'})

    def test_fixed_setting_cannot_be_overridden(self):
        definition = load_package(ROOT / 'examples' / 'adapters' / 'bitfsae').definition
        with self.assertRaises(ValueError):
            resolve_definition(definition, {'profile.reviewer_required': False})

    def test_explicit_none_does_not_apply_field_default(self):
        field = {'id': 'x', 'type': 'text', 'label': 'X', 'default': 'fallback'}
        self.assertIsNone(validate_field_value(field, None))


class AdapterPolicyTests(unittest.TestCase):
    def test_typed_values_normalize_without_losing_account_strings(self):
        self.assertEqual(validate_field_value({'id':'n','type':'integer','label':'n'}, '12'), 12)
        self.assertEqual(validate_field_value({'id':'m','type':'money','label':'m'}, '12.30'), '12.30')
        self.assertEqual(validate_field_value({'id':'d','type':'decimal','label':'d'}, '1.500'), '1.500')
        self.assertEqual(validate_field_value({'id':'account','type':'text','label':'账号'}, '00123'), '00123')

    def test_invalid_values_raise_structured_exception(self):
        with self.assertRaises(FieldValidationError) as cm:
            validate_field_value({'id':'b','type':'boolean','label':'布尔'}, 'false')
        self.assertEqual(cm.exception.diagnostics[0]['code'], 'FIELD_VALUE_TYPE')

    def test_three_valued_condition_and_composition(self):
        expr = {'field':'invoice.total','op':'gte','value':'100.00'}
        self.assertIsNone(evaluate_condition(expr, {}, 'complete'))
        self.assertTrue(evaluate_condition(expr, {'invoice':{'total':'100.00'}}, 'complete'))
        self.assertFalse(evaluate_condition({'all':[expr,{'field':'invoice.title_id','op':'eq','value':'t'}]}, {'invoice':{'total':'10.00'}}, 'complete'))

    def test_reviewer_requirement_and_declared_paid_rule(self):
        definition = load_package(ROOT / 'examples' / 'adapters' / 'bitfsae').definition
        definition = resolve_definition(definition)
        definition['effective_settings']['profile.reviewer_required'] = True
        missing = evaluate_policy(definition, {'entry':{'claimant':{'reviewer':''}},'invoice':{'total':'10.00'}}, {}, 'complete')
        self.assertIn('REVIEWER_REQUIRED', {x['code'] for x in missing})
        self.assertIn('RULE_FIELD_REQUIRED', {x['code'] for x in missing})

    def test_export_only_checks_fields_declared_by_selected_output(self):
        definition={'fields':[{'id':'batch_code','scope':'batch','label':'批次号','type':'text','required_at':['export']}],
                    'outputs':[{'id':'overview','required_fields':[]}]}
        result=evaluate_policy(definition, {'export':{'output_id':'overview'}}, {}, 'export')
        self.assertNotIn('FIELD_REQUIRED', {x['code'] for x in result})

    def test_conditions_coerce_numeric_and_date_operands(self):
        self.assertTrue(evaluate_condition(
            {'field':'invoice.total','op':'eq','value':'1.00'},
            {'invoice':{'total':'1.0'}}, 'complete'))
        self.assertTrue(evaluate_condition(
            {'field':'invoice.total','op':'in','value':['0.50','1.00']},
            {'invoice':{'total':'1.0'}}, 'complete'))
        self.assertTrue(evaluate_condition(
            {'field':'entry.fields.date','op':'gt','value':'2025-01-01'},
            {'entry':{'fields':{'date':'2025-01-02'}}}, 'complete',
            {'fields':[{'scope':'entry','id':'date','type':'date'}]}))

    def test_condition_empty_string_and_list_are_unknown_but_present_is_false(self):
        for value in ('', []):
            with self.subTest(value=value):
                context={'invoice':{'total':value}}
                self.assertIsNone(evaluate_condition(
                    {'field':'invoice.total','op':'eq','value':'0.00'},context,'complete'))
                self.assertFalse(evaluate_condition(
                    {'field':'invoice.total','op':'present'},context,'complete'))

    def test_empty_required_multiselect_is_reported_missing(self):
        definition={'fields':[{'id':'tags','scope':'entry','label':'标签','type':'multiselect',
                              'required_at':['complete'],'options':[{'value':'a','label':'A'}]}],
                    'materials':[],'rules':[],'outputs':[]}
        result=evaluate_policy(definition,{'entry':{'fields':{'tags':[]}}},{},'complete')
        self.assertIn('FIELD_REQUIRED',{item['code'] for item in result})

    def test_material_maximum_is_enforced_at_export_stage(self):
        definition={'materials':[{'id':'receipts','label':'收据','min_count':0,'max_count':2}],
                    'fields':[],'rules':[],'outputs':[]}
        result=evaluate_policy(definition,{'export':{'output_id':'bundle'}},{'receipts':3},'export')
        self.assertIn('MATERIAL_MAXIMUM',{item['code'] for item in result})


class AdapterDomainValidationTests(unittest.TestCase):
    def _mutate_example(self, mutate):
        import shutil
        with tempfile.TemporaryDirectory() as temp:
            package=Path(temp)/'pkg'
            shutil.copytree(ROOT/'examples/adapters/minimal',package)
            mutate(package)
            return validate_package(package)

    def test_in_rule_operand_is_validated(self):
        def mutate(package):
            path=package/'rules.json'; data=json.loads(path.read_text('utf-8'))
            data['rules']=[{'id':'check','stage':'complete',
                'when':{'field':'invoice.total','op':'in','value':1},
                'require':[],'message':'check'}]
            path.write_text(json.dumps(data),'utf-8')
        result=self._mutate_example(mutate)
        self.assertIn('RULE_OPERAND_TYPE',{item['code'] for item in result['errors']})

    def test_rule_required_field_references_must_exist_and_match_stage(self):
        def mutate(package):
            path=package/'fields.json'; fields=json.loads(path.read_text('utf-8'))
            fields['fields']=[{'id':'code','scope':'batch','label':'批次号','type':'text',
                'required_at':[],'presentation':'visible','sensitive':False,'transfer':'include'}]
            path.write_text(json.dumps(fields),'utf-8')
            path=package/'manifest.json'; manifest=json.loads(path.read_text('utf-8'))
            manifest['requires']['capabilities'].append('fields.v1')
            path.write_text(json.dumps(manifest),'utf-8')
            path=package/'rules.json'; data=json.loads(path.read_text('utf-8'))
            data['rules']=[{'id':'check','stage':'complete',
                'when':{'field':'invoice.total','op':'gte','value':'0'},
                'require':[{'field':'batch.fields.code'}],'message':'check'}]
            path.write_text(json.dumps(data),'utf-8')
        result=self._mutate_example(mutate)
        self.assertIn('RULE_FIELD_STAGE_INVALID',{item['code'] for item in result['errors']})

    def test_batch_group_by_requires_declared_scalar_field(self):
        def mutate(package):
            path=package/'outputs.json'; data=json.loads(path.read_text('utf-8'))
            data['outputs'][0]['group_by']=['title','batch.fields.missing']
            path.write_text(json.dumps(data),'utf-8')
        result=self._mutate_example(mutate)
        self.assertIn('OUTPUT_GROUP_FIELD_INVALID',{item['code'] for item in result['errors']})

    def test_multiselect_cannot_be_batch_group_key(self):
        def mutate(package):
            fields_path=package/'fields.json'; fields=json.loads(fields_path.read_text('utf-8'))
            fields['fields']=[{'id':'tags','scope':'batch','label':'标签','type':'multiselect',
                'required_at':[],'presentation':'visible','sensitive':False,'transfer':'include',
                'options':[{'value':'a','label':'A'}]}]
            fields_path.write_text(json.dumps(fields),'utf-8')
            path=package/'outputs.json'; data=json.loads(path.read_text('utf-8'))
            data['outputs'][0]['group_by']=['title','batch.fields.tags']
            path.write_text(json.dumps(data),'utf-8')
        result=self._mutate_example(mutate)
        self.assertIn('OUTPUT_GROUP_FIELD_INVALID',{item['code'] for item in result['errors']})

    def test_required_reviewer_cannot_be_hidden_but_optional_reviewer_can(self):
        def mutate(required, presentation):
            def edit(package):
                path=package/'scheme.json'; data=json.loads(path.read_text('utf-8'))
                data['settings']={
                    'profile.reviewer_required':{'default':required,'editable':True,'presentation':'visible'},
                    'profile.reviewer_presentation':{'default':presentation,'editable':True,'presentation':'visible'}}
                path.write_text(json.dumps(data),'utf-8')
            return self._mutate_example(edit)
        denied=mutate(True,'hidden')
        self.assertIn('PROFILE_HIDDEN_REQUIRED',{x['code'] for x in denied['errors']})
        self.assertTrue(mutate(False,'hidden')['ok'])
        self.assertTrue(mutate(True,'advanced')['ok'])

    def test_visible_when_may_read_own_scope_but_not_another_form_scope(self):
        def mutate(package):
            path=package/'fields.json';data=json.loads(path.read_text('utf-8'))
            data['fields']=[{'id':'code','scope':'batch','label':'批次编号','type':'text',
                'required_at':[],'presentation':'visible','sensitive':False,'transfer':'include',
                'visible_when':{'field':'invoice.total','op':'gt','value':'0'}}]
            path.write_text(json.dumps(data),'utf-8')
            path=package/'manifest.json';manifest=json.loads(path.read_text('utf-8'))
            manifest['requires']['capabilities'].extend(['fields.v1','rules.v1'])
            path.write_text(json.dumps(manifest),'utf-8')
        result=self._mutate_example(mutate)
        self.assertIn('RULE_FIELD_STAGE_INVALID',{item['code'] for item in result['errors']})

    def test_import_defaults_are_registered_typed_and_effective(self):
        import shutil
        from tidoc.adapters.resolver import resolve_definition
        with tempfile.TemporaryDirectory() as temp:
            package=Path(temp)/'pkg';shutil.copytree(ROOT/'examples/adapters/minimal',package)
            path=package/'scheme.json';scheme=json.loads(path.read_text('utf-8'))
            scheme['import_defaults']={'entry.default_paid_to_invoice':False,'entry.suggested_tags':['lab']}
            path.write_text(json.dumps(scheme),'utf-8')
            result=load_package(package)
            effective=resolve_definition(result.definition)['effective_settings']
            self.assertFalse(effective['entry.default_paid_to_invoice'])
            self.assertEqual(effective['entry.suggested_tags'],['lab'])

    def test_import_defaults_reject_unknown_keys_and_settings_shadowing(self):
        def mutate(package):
            path=package/'scheme.json';scheme=json.loads(path.read_text('utf-8'))
            scheme['import_defaults']={'arbitrary':{'anything':True}}
            path.write_text(json.dumps(scheme),'utf-8')
        result=self._mutate_example(mutate)
        self.assertIn('SCHEMA_INVALID',{x['code'] for x in result['errors']})

    def test_core_generic_output_ids_are_reserved(self):
        def mutate(package):
            path=package/'outputs.json';data=json.loads(path.read_text('utf-8'))
            data['outputs'][0]['id']='generic_overview'
            path.write_text(json.dumps(data),'utf-8')
        result=self._mutate_example(mutate)
        self.assertIn('OUTPUT_ID_RESERVED',{x['code'] for x in result['errors']})


if __name__ == '__main__':
    unittest.main()


def _bitfsae_materials(revision):
    import json as _json
    roles = _json.loads((ROOT / 'tidoc/builtin_adapters/org.bitfsae.reimbursement/materials.json').read_text('utf-8'))['roles']
    # 包 1.0.0 与现在只差一处：查验单当时是必需材料。
    return roles if revision == 'now' else _roles(roles, inspection_pdf=1)


def _roles(base_roles, **changes):
    from copy import deepcopy
    roles = deepcopy(base_roles)
    for role in roles:
        if role['id'] in changes:
            role['min_count'] = changes[role['id']]
    return roles


def test_rebase_keeps_roles_the_user_added_and_roles_the_user_removed():
    from tidoc.adapters.service import AdapterService

    old = {'materials': [{'id': 'a', 'min_count': 1}, {'id': 'b', 'min_count': 1}, {'id': 'c', 'min_count': 0}]}
    new = {'materials': [{'id': 'a', 'min_count': 1}, {'id': 'b', 'min_count': 0}, {'id': 'c', 'min_count': 0}, {'id': 'd', 'min_count': 0}]}
    mine = [{'id': 'a', 'min_count': 0}, {'id': 'b', 'min_count': 1}, {'id': 'extra', 'min_count': 1}]   # a 改过；c 被删；加了 extra
    rebased = AdapterService._rebase_overrides(old, new, {'materials': mine, 'settings': {'x': 1}})
    assert [(r['id'], r['min_count']) for r in rebased['materials']] == [('a', 0), ('b', 0), ('d', 0), ('extra', 1)]
    # b 与旧默认相同，跟随新默认；c 保持删除；新包新增的 d 加入；其余覆盖原样保留。
    assert rebased['settings'] == {'x': 1}
    # 没有任何自定义时不留下材料覆盖，之后继续跟随包。
    assert 'materials' not in AdapterService._rebase_overrides(old, new, {'materials': old['materials']})


def test_rebase_of_the_real_bitfsae_packages_only_follows_roles_the_user_left_alone():
    from tidoc.adapters.service import AdapterService

    old, new = {'materials': _bitfsae_materials('before')}, {'materials': _bitfsae_materials('now')}
    minimums = lambda result: {r['id']: r['min_count'] for r in result.get('materials', new['materials'])}
    # 明确改过的（实物图改为必需）保留，没动过的查验单跟随新默认。
    assert minimums(AdapterService._rebase_overrides(old, new, {'materials': _roles(old['materials'], physical_image=1)}))['physical_image'] == 1
    assert minimums(AdapterService._rebase_overrides(old, new, {'materials': _roles(old['materials'], physical_image=1)}))['inspection_pdf'] == 0
    # 局限：保存过材料要求、且查验单仍是旧默认「必需」的覆盖，和「没动过」无法区分，也跟随新默认。
    assert minimums(AdapterService._rebase_overrides(old, new, {'materials': _roles(old['materials'], inspection_pdf=1)}))['inspection_pdf'] == 0


def test_declared_materials_only_cover_roles_the_package_configures():
    # 协议会为所有方案注入内置材料；界面只应展示方案真正声明的角色。
    minimal = load_package(ROOT / 'examples' / 'adapters' / 'minimal')
    assert minimal.definition['declared_materials'] == ['invoice']
    injected = {role['id'] for role in minimal.definition['materials']}
    assert {'invoice', 'payment_screenshot', 'physical_image', 'inspection_pdf'} <= injected


def test_schema_validate_reuses_compiled_validator_for_identical_schema(monkeypatch):
    import tidoc.adapters.loader as loader

    with loader._SCHEMA_VALIDATOR_CACHE_LOCK:
        loader._SCHEMA_VALIDATOR_CACHE.clear()

    real_validator_cls = loader.Draft202012Validator
    constructed = []

    def counting_validator(schema, *args, **kwargs):
        constructed.append(schema)
        return real_validator_cls(schema, *args, **kwargs)

    monkeypatch.setattr(loader, 'Draft202012Validator', counting_validator)
    manifest = json.loads((ROOT / 'examples' / 'adapters' / 'minimal' / 'manifest.json').read_text('utf-8'))

    assert loader._schema_validate('manifest.json', manifest) == []
    assert loader._schema_validate('manifest.json', manifest) == []
    assert loader._schema_validate('manifest.json', manifest) == []
    assert len(constructed) == 1


def test_schema_validate_same_path_schema_update_does_not_use_stale_validator(monkeypatch, tmp_path):
    import tidoc.adapters.loader as loader

    with loader._SCHEMA_VALIDATOR_CACHE_LOCK:
        loader._SCHEMA_VALIDATOR_CACHE.clear()

    schema_path = tmp_path / 'manifest.schema.json'
    schema_v1 = {
        '$schema': 'https://json-schema.org/draft/2020-12/schema',
        'type': 'object',
        'required': ['code'],
        'properties': {'code': {'type': 'string', 'minLength': 1}},
        'additionalProperties': False,
    }
    # Same byte length as schema_v1 (minLength 1 -> 5) to ensure content-hash detects in-place edits.
    schema_v2 = {
        '$schema': 'https://json-schema.org/draft/2020-12/schema',
        'type': 'object',
        'required': ['code'],
        'properties': {'code': {'type': 'string', 'minLength': 5}},
        'additionalProperties': False,
    }
    raw_v1 = json.dumps(schema_v1)
    raw_v2 = json.dumps(schema_v2)
    assert len(raw_v1) == len(raw_v2)

    monkeypatch.setattr(loader, 'SCHEMA_DIR', tmp_path)
    schema_path.write_text(raw_v1, encoding='utf-8')
    assert loader._schema_validate('manifest.json', {'code': 'ab'}) == []

    schema_path.write_text(raw_v2, encoding='utf-8')
    diagnostics = loader._schema_validate('manifest.json', {'code': 'ab'})
    assert len(diagnostics) == 1
    assert diagnostics[0]['code'] == 'SCHEMA_INVALID'
    assert diagnostics[0]['location'] == '/code'


def test_schema_validate_valid_then_invalid_preserves_errors_and_paths():
    from jsonschema import Draft202012Validator
    import tidoc.adapters.loader as loader

    with loader._SCHEMA_VALIDATOR_CACHE_LOCK:
        loader._SCHEMA_VALIDATOR_CACHE.clear()

    valid_manifest = json.loads((ROOT / 'examples' / 'adapters' / 'minimal' / 'manifest.json').read_text('utf-8'))
    assert loader._schema_validate('manifest.json', valid_manifest) == []

    invalid_manifest = {
        **valid_manifest,
        'package_id': 123,
        'requires': {'capabilities': 'not-a-list'},
        'unexpected_field': True,
    }
    cached_diags = loader._schema_validate('manifest.json', invalid_manifest)

    raw_schema = json.loads((loader.SCHEMA_DIR / loader.JSON_FILES['manifest.json']).read_text('utf-8'))
    expected_validator = Draft202012Validator(raw_schema)
    expected_diags = [
        loader._diag('SCHEMA_INVALID', e.message, 'manifest.json', '/' + '/'.join(map(str, e.absolute_path)))
        for e in sorted(expected_validator.iter_errors(invalid_manifest), key=lambda x: list(map(str, x.absolute_path)))
    ]

    assert cached_diags
    assert cached_diags == expected_diags
    assert {d['location'] for d in cached_diags} >= {'/package_id', '/requires/capabilities', '/'}


def test_schema_validator_cache_is_bounded_lru(monkeypatch, tmp_path):
    import tidoc.adapters.loader as loader

    with loader._SCHEMA_VALIDATOR_CACHE_LOCK:
        loader._SCHEMA_VALIDATOR_CACHE.clear()

    monkeypatch.setattr(loader, 'SCHEMA_DIR', tmp_path)
    monkeypatch.setattr(loader, '_SCHEMA_VALIDATOR_CACHE_MAXSIZE', 3)
    schema_path = tmp_path / 'manifest.schema.json'

    for min_len in range(1, 7):
        schema = {
            '$schema': 'https://json-schema.org/draft/2020-12/schema',
            'type': 'object',
            'properties': {'value': {'type': 'string', 'minLength': min_len}},
        }
        schema_path.write_text(json.dumps(schema), encoding='utf-8')
        assert loader._schema_validate('manifest.json', {'value': 'x' * min_len}) == []
        with loader._SCHEMA_VALIDATOR_CACHE_LOCK:
            assert len(loader._SCHEMA_VALIDATOR_CACHE) <= 3

    with loader._SCHEMA_VALIDATOR_CACHE_LOCK:
        assert len(loader._SCHEMA_VALIDATOR_CACHE) == 3


def test_schema_validate_is_thread_safe_under_concurrent_calls():
    from concurrent.futures import ThreadPoolExecutor
    import tidoc.adapters.loader as loader

    with loader._SCHEMA_VALIDATOR_CACHE_LOCK:
        loader._SCHEMA_VALIDATOR_CACHE.clear()

    pkg = load_package(ROOT / 'examples' / 'adapters' / 'generic')
    defn = pkg.definition
    valid_manifest = defn['manifest']
    invalid_manifest = {**valid_manifest, 'package_id': 999}
    valid_scheme = defn['scheme']
    invalid_scheme = {**valid_scheme, 'titles': 'bad-titles'}

    def worker(idx: int):
        for step in range(25):
            if (idx + step) % 4 == 0:
                assert loader._schema_validate('manifest.json', valid_manifest) == []
            elif (idx + step) % 4 == 1:
                diags = loader._schema_validate('manifest.json', invalid_manifest)
                assert diags and diags[0]['code'] == 'SCHEMA_INVALID' and diags[0]['location'] == '/package_id'
            elif (idx + step) % 4 == 2:
                assert loader._schema_validate('scheme.json', valid_scheme) == []
            else:
                diags = loader._schema_validate('scheme.json', invalid_scheme)
                assert diags and diags[0]['code'] == 'SCHEMA_INVALID' and diags[0]['location'] == '/titles'

    with ThreadPoolExecutor(max_workers=8) as pool:
        futures = [pool.submit(worker, i) for i in range(8)]
        for fut in futures:
            fut.result()
