"""Safe XML parsing helpers — отключают XXE и сетевые ресурсы.

lxml по умолчанию разрешает entity expansion, загрузку внешних DTD и сетевые
запросы из XML. Для user-uploaded файлов (FB2, EPUB OPF, EPUB container.xml)
это даёт XXE-атаку: чтение /etc/passwd через file:// entity, billion laughs
DoS, сетевые запросы во внутренние ресурсы через external DTD.

Используем эти хелперы вместо прямых etree.parse / etree.fromstring везде,
где парсим bytes/файл от пользователя.
"""
from typing import Union

from lxml import etree  # pyright: ignore[reportAttributeAccessIssue]  # lxml stubs miss etree


def _make_parser(*, any_length: bool = False) -> etree.XMLParser:
    return etree.XMLParser(
        huge_tree=any_length,
        resolve_entities=False,
        no_network=True,
        load_dtd=False,
        dtd_validation=False,
    )


def fromstring(text: Union[bytes, str], *, any_length: bool = False) -> etree._Element:
    """`any_length` — без предела в 10 млн знаков на один текст.

    Раздувание сущностей и бесконечную вложенность libxml2 отклоняет и тогда.
    """
    return etree.fromstring(text, parser=_make_parser(any_length=any_length))


def page(data: bytes) -> etree._Element:
    """Страница книги: XHTML, а с ошибками в разметке — как HTML."""
    try:
        return fromstring(data)
    except etree.XMLSyntaxError:
        return etree.fromstring(data, parser=etree.HTMLParser(no_network=True))
