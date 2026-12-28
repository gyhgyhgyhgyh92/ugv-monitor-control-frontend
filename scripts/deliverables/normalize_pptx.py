#!/usr/bin/env python3
"""修正 PptxGenJS 生成的 presentation.xml 子元素顺序使其严格符合 ECMA-376 CT_Presentation 序列。"""
import os
import sys
import zipfile
from lxml import etree

ORDER = [
    'sldMasterIdLst', 'notesMasterIdLst', 'handoutMasterIdLst', 'sldIdLst', 'sldSz', 'notesSz',
    'smartTags', 'embeddedFontLst', 'custShowLst', 'photoAlbum', 'custDataLst', 'kinsoku',
    'defaultTextStyle', 'modifyVerifier', 'extLst',
]


def normalize(pptx_path):
    pptx_path = os.path.abspath(pptx_path)
    tmp_path = pptx_path + '.norm.tmp'
    with zipfile.ZipFile(pptx_path, 'r') as zin:
        pres_xml = zin.read('ppt/presentation.xml')
        parser = etree.XMLParser(no_network=True, remove_blank_text=False)
        root = etree.fromstring(pres_xml, parser=parser)
        ns = '{http://schemas.openxmlformats.org/presentationml/2006/main}'
        rank = {ns + name: i for i, name in enumerate(ORDER)}
        children = list(root)
        children.sort(key=lambda el: rank.get(el.tag, len(ORDER)))
        for ch in list(root):
            root.remove(ch)
        for ch in children:
            root.append(ch)
        new_xml = etree.tostring(root, xml_declaration=True, encoding='UTF-8', standalone=True)
        with zipfile.ZipFile(tmp_path, 'w', zipfile.ZIP_DEFLATED) as zout:
            for item in zin.infolist():
                data = new_xml if item.filename == 'ppt/presentation.xml' else zin.read(item.filename)
                zout.writestr(item, data)
    os.replace(tmp_path, pptx_path)


if __name__ == '__main__':
    normalize(sys.argv[1])
    print('PPTX presentation.xml 子元素顺序已规范化')
