#!/usr/bin/env python3
"""纯离线 OOXML Schema 校验（复用 docx skill 官方 DOCXSchemaValidator / PPTXSchemaValidator 全套规则）。
- 官方 schemas 复制到工作区 test-results/ooxml-local-schemas，仅改写 3 处远程 schemaLocation 为同目录本地文件；
- 所有解析强制 libxml2 no_network=True，绝不发起任何网络请求；解压在工作区 test-results/ooxml-unpack（不写系统 Temp）。
用法: python scripts/deliverables/validate_offline.py <a.docx> [b.pptx ...]
"""
import os
import shutil
import sys
import zipfile
from pathlib import Path

from lxml import etree

DOCX_SKILL_DIR = r'C:\Users\hzt\.codebuddy\plugins\cache\codebuddy-plugins-official\docx\unknown\scripts\office'

DC_XSD = '''<?xml version="1.0" encoding="UTF-8"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="http://purl.org/dc/elements/1.1/" xmlns="http://purl.org/dc/elements/1.1/" elementFormDefault="qualified" attributeFormDefault="unqualified">
  <xs:element name="title" type="xs:string"/>
  <xs:element name="subject" type="xs:string"/>
  <xs:element name="creator" type="xs:string"/>
  <xs:element name="description" type="xs:string"/>
  <xs:element name="language" type="xs:string"/>
  <xs:element name="date" type="xs:string"/>
  <xs:element name="identifier" type="xs:string"/>
  <xs:element name="rights" type="xs:string"/>
  <xs:element name="type" type="xs:string"/>
</xs:schema>
'''

DCTERMS_XSD = '''<?xml version="1.0" encoding="UTF-8"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="http://purl.org/dc/terms/" xmlns="http://purl.org/dc/terms/" elementFormDefault="qualified" attributeFormDefault="unqualified">
  <xs:simpleType name="W3CDTF"><xs:restriction base="xs:string"/></xs:simpleType>
  <xs:element name="created" type="W3CDTF"/>
  <xs:element name="modified" type="W3CDTF"/>
</xs:schema>
'''


def prepare_local_schemas(base: Path) -> Path:
    dst = base / 'test-results' / 'ooxml-local-schemas'
    if not (dst / 'ISO-IEC29500-4_2016' / 'wml.xsd').exists():
        shutil.copytree(os.path.join(DOCX_SKILL_DIR, 'schemas'), dst, dirs_exist_ok=True)
    ecma = dst / 'ecma' / 'fouth-edition'
    (ecma / 'dc.xsd').write_text(DC_XSD, encoding='utf-8')
    (ecma / 'dcterms.xsd').write_text(DCTERMS_XSD, encoding='utf-8')
    core = ecma / 'opc-coreProperties.xsd'
    txt = core.read_text(encoding='utf-8')
    txt = txt.replace('http://dublincore.org/schemas/xmls/qdc/2003/04/02/dc.xsd', 'dc.xsd')
    txt = txt.replace('http://dublincore.org/schemas/xmls/qdc/2003/04/02/dcterms.xsd', 'dcterms.xsd')
    txt = txt.replace('<xs:import id="xml" namespace="http://www.w3.org/XML/1998/namespace"/>', '<xs:import id="xml" namespace="http://www.w3.org/XML/1998/namespace" schemaLocation="../../ISO-IEC29500-4_2016/xml.xsd"/>')
    core.write_text(txt, encoding='utf-8')
    xml_xsd = dst / 'ISO-IEC29500-4_2016' / 'xml.xsd'
    xt = xml_xsd.read_text(encoding='utf-8').replace('http://www.w3.org/2001/03/xml.xsd', 'xml.xsd')
    xml_xsd.write_text(xt, encoding='utf-8')
    return dst


def main():
    sys.path.insert(0, DOCX_SKILL_DIR)
    _orig_parse = etree.parse

    def offline_parse(source, parser=None, **kw):
        return _orig_parse(source, parser=etree.XMLParser(no_network=True, resolve_entities=False), **kw)

    etree.parse = offline_parse

    from validators.docx import DOCXSchemaValidator
    from validators.pptx import PPTXSchemaValidator

    root_ws = Path(__file__).resolve().parents[2]
    schemas_dir = prepare_local_schemas(root_ws)
    unpack_base = root_ws / 'test-results' / 'ooxml-unpack'
    unpack_base.mkdir(parents=True, exist_ok=True)

    ok_all = True
    for arg in sys.argv[1:]:
        fp = Path(arg).resolve()
        tag = 'pptx' if fp.suffix.lower() == '.pptx' else 'docx'
        ud = unpack_base / f'{fp.stem}_{tag}'
        if ud.exists():
            shutil.rmtree(ud, ignore_errors=True)
        ud.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(fp, 'r') as zf:
            zf.extractall(ud)
        v = PPTXSchemaValidator(ud, original_file=None) if tag == 'pptx' else DOCXSchemaValidator(ud, original_file=None)
        v.schemas_dir = schemas_dir
        ok = v.validate()
        print(f'[OFFLINE SCHEMA VALIDATE] {fp.name}: {"PASS" if ok else "FAIL"}', flush=True)
        ok_all = ok_all and ok
    sys.exit(0 if ok_all else 1)


if __name__ == '__main__':
    main()
