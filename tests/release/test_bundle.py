"""Packaging checks for the maintainer. No application or provider is launched."""
from io import BytesIO
from zipfile import ZipFile
import pytest

from scripts import package_v4 as kit


def archive(entries):
    out = BytesIO()
    with ZipFile(out, "w") as z:
        for name, data in entries:
            z.writestr(name, data)
    return out.getvalue()


def test_nested_zip_is_a_byte_match_not_just_a_filename_match():
    contents = {"app.js": b"trusted"}
    kit.verify_zip(archive([("Shunlu/app.js", b"trusted")]), contents)
    with pytest.raises(ValueError):
        kit.verify_zip(archive([("Shunlu/app.js", b"previous build")]), contents)


@pytest.mark.parametrize("extra", [
    "Shunlu/APP.js", "Shunlu/.env", "../.env", "Shunlu/../keys", "Shunlu/app.js:stream",
    "Shunlu/filename.", "Shunlu/.git/config", "Shunlu/users.log", "shunlu/test",
])
def test_unlisted_or_colliding_material_is_rejected(extra):
    data = archive([("Shunlu/app.js", b"trusted"), (extra, b"ignored?")])
    with pytest.raises(ValueError):
        kit.verify_zip(data, {"app.js": b"trusted"})


def test_documents_cannot_hide_a_token_in_runs():
    content = "<body><r>" + "b"*15 + "</r><r>" + "a"*17 + "</r></body>"
    with pytest.raises((SystemExit, ValueError), match="凭据"):
        kit.office_text(archive([("word/document.xml", content)]))


@pytest.mark.parametrize("name", ["word/vbaProject.bin", "word/activeX/control.xml", "word/embeddings/raw.bin"])
def test_unsupported_office_payloads_blocked(name):
    with pytest.raises(ValueError):
        kit.office_text(archive([("word/document.xml", "<body/>"), (name, b"unexpected")]))


def test_office_internal_chart_is_scanned_too():
    chart = archive([("xl/worksheets/sheet1.xml", "<root>" + "e"*32 + "</root>")])
    deck = archive([("ppt/embeddings/example.xlsx", chart)])
    with pytest.raises((ValueError, SystemExit), match="凭据"):
        kit.office_text(deck)


def test_semantic_checks_reject_old_or_empty_material():
    for message in ("上一个版本", "顺路开店 V4", "高德能力", " ".join(["无关的内容"]*1000)):
        with pytest.raises(ValueError):
            kit.verify_story(message, proposal=True)


def test_media_audit_rejects_stale_captions():
    with pytest.raises(ValueError):
        kit.caption_length(b"1\n00:00:00,000 --> 00:00:01,000\nHello!\n")


def test_offline_pages_resolve_all_their_local_links_and_reject_external_assets():
    pytest.importorskip("markdown_it", reason="The maintainer's HTML builder uses requirements-release.txt")
    pages = kit.pages()
    assert set(pages) == {kit.ENTRY, kit.GUIDE}
    kit.check_links(pages)
    for src in ("../outside", "unknown.zip", "https://example.invalid/remote.jpg", "file:///D:/file"):
        changed = {**pages, kit.ENTRY: pages[kit.ENTRY] + f'<img src="{src}">'.encode()}
        with pytest.raises(ValueError):
            kit.check_links(changed)


def test_hash_list_is_stable_and_handles_chinese_filenames():
    a = {"应用演示.html": b"offline", "说明.txt": b"manual"}
    assert kit.manifest(a) == kit.manifest(dict(reversed(list(a.items()))))
    assert len(kit.manifest(a).decode().splitlines()) == 2
    assert kit.manifest(a) != kit.manifest({**a, "说明.txt": b"extra"})


def test_rejects_private_material_in_an_unsigned_declaration():
    for label in ("未填写", "符合性声明" + "1"*18):
        with pytest.raises(ValueError):
            kit.check_declaration(label)
