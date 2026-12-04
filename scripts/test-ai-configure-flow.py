"""Build first, then exercise API-key setup with fake IPC; no provider requests."""
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[1] / "dist"
ROOT = "/fixture/configure-flow"
NOW = datetime.now().astimezone().replace(hour=0, minute=0, second=0, microsecond=0)


class Fixture:
    def __init__(self):
        self.configured = False
        self.analysis_calls = []
        self.fail_analysis = False
        self.commits = [dict(
            id=f"{number:040x}", parents=["f" * 40], subject=f"Change {number}",
            author=name, email=name.lower() + "@example.test",
            time=int((NOW - timedelta(days=1) + timedelta(hours=number + 9)).timestamp()),
            files=[dict(path="src/app.ts", old=None, added=number * 3, deleted=1,
                        binary=False, category="code", excluded=False)])
            for number, name in [(1, "Ada"), (2, "Bo")]]

    def invoke(self, command, args=None):
        args = args or {}
        status = lambda: dict(configured=self.configured, persistent=False,
                              model="deepseek-flash", ruleVersion="git-effort-v2")
        if command == "launch_path":
            return ROOT
        if command == "open_repo":
            return dict(root=ROOT, branch="main", reference="refs/heads/main", head="a" * 40,
                        files=[], email="ada@example.test", indexToken=None, tracking=None)
        if command == "log_refs":
            return [dict(name="main", tip="a" * 40, kind="local")]
        if command == "log_page":
            return dict(rows=[], more=False)
        if command == "analytics_query":
            return dict(commits=self.commits, shallow=False, warnings=[], scanned=2)
        if command == "ai_status":
            return status()
        if command == "ai_configure":
            assert args["apiKey"] == "sk-fixture-only-key"
            self.configured = True
            return status()
        if command == "ai_analyze":
            assert self.configured
            self.analysis_calls.append(args)
            if self.fail_analysis:
                raise ValueError("fixture temporary failure")
            selected = [c for c in self.commits if c["id"] in args["ids"]]
            return dict(key=":".join(args["ids"]), model="deepseek-flash", ruleVersion="git-effort-v2",
                        analyzedAt=int(NOW.timestamp()), cached=False, points=3,
                        difficulty="medium", kind="feature", summary="完成可见代码改动", evaluation="改动涉及状态分支，主要投入在逻辑处理与验证；建议补充异常路径测试。",
                        factors=dict(logic=3, scope=2, risk=3, validation=3),
                        evidence=[dict(path="src/app.ts", reason="可见逻辑变更")],
                        confidence="medium", limitations=[], tokens=10,
                        analyzedFiles=len(selected), omittedFiles=0, omittedLines=0,
                        analyzedLines=sum(f["added"] + f["deleted"] for c in selected for f in c["files"]))
        raise AssertionError(command)


def open_dashboard(browser):
    fixture = Fixture()
    page = browser.new_page(viewport=dict(width=1360, height=900))
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def route_request(route):
        address = urlparse(route.request.url)
        assert address.netloc == "opengit.test", "Unexpected external request"
        route.fulfill(path=DIST / (address.path.lstrip("/") or "index.html"))

    page.route("**/*", route_request)
    page.expose_function("invokeFixture", fixture.invoke)
    page.add_init_script("window.__TAURI_INTERNALS__ = {invoke: (command, args) => window.invokeFixture(command, args)}")
    page.goto("http://opengit.test/")
    page.get_by_role("navigation").get_by_role("button", name="贡献统计").click()
    expect(page.locator(".analyticsGroup")).to_have_count(2)
    expect(page.get_by_role("button", name="配置密钥并分析", exact=True)).to_be_enabled()
    return fixture, page, errors


def fill_key(dialog):
    dialog.get_by_label("API Key", exact=True).fill("sk-fixture-only-key")


with sync_playwright() as playwright:
    browser = playwright.chromium.launch()

    # The analysis entry continues exactly the selected groups after saving.
    fixture, page, errors = open_dashboard(browser)
    page.get_by_label("选择当前全部改动组", exact=True).uncheck()
    page.locator(".analyticsGroupHeading > input").first.check()
    page.get_by_role("button", name="配置密钥并分析", exact=True).click()
    dialog = page.get_by_role("dialog", name="DeepSeek 设置")
    expect(dialog.get_by_text("保存后将分析 1 组已选改动", exact=False)).to_be_visible()
    fill_key(dialog)
    dialog.get_by_role("button", name="保存并开始分析", exact=True).click()
    expect(dialog).not_to_be_visible()
    expect(page.locator(".gradientBlue > strong")).to_have_text("55/100")
    assert len(fixture.analysis_calls) == 1
    assert fixture.analysis_calls[0]["ids"] == [f"{2:040x}"]
    assert not errors, errors
    page.close()

    # Opening settings directly only saves credentials.
    fixture, page, errors = open_dashboard(browser)
    page.get_by_role("button", name="DeepSeek 设置", exact=True).click()
    dialog = page.get_by_role("dialog", name="DeepSeek 设置")
    fill_key(dialog)
    dialog.get_by_role("button", name="保存配置", exact=True).click()
    expect(dialog.get_by_text("配置已保存。", exact=True)).to_be_visible()
    page.wait_for_timeout(200)
    assert fixture.configured and not fixture.analysis_calls
    assert not errors, errors
    page.close()

    # Closing setup discards the pending intent, including later direct saves.
    fixture, page, errors = open_dashboard(browser)
    page.get_by_role("button", name="配置密钥并分析", exact=True).click()
    page.get_by_role("dialog", name="DeepSeek 设置").get_by_role("button", name="关闭", exact=True).click()
    assert not fixture.analysis_calls
    page.get_by_role("button", name="DeepSeek 设置", exact=True).click()
    dialog = page.get_by_role("dialog", name="DeepSeek 设置")
    fill_key(dialog)
    dialog.get_by_role("button", name="保存配置", exact=True).click()
    expect(dialog.get_by_text("配置已保存。", exact=True)).to_be_visible()
    page.wait_for_timeout(200)
    assert not fixture.analysis_calls
    assert not errors, errors
    page.close()

    # A changed branch/date scope must not execute an obsolete selection.
    fixture, page, errors = open_dashboard(browser)
    page.get_by_role("button", name="配置密钥并分析", exact=True).click()
    dialog = page.get_by_role("dialog", name="DeepSeek 设置")
    page.get_by_label("统计范围", exact=True).evaluate("element => { element.value = 'ALL'; element.dispatchEvent(new Event('change', {bubbles:true})); }")
    fill_key(dialog)
    dialog.get_by_role("button", name="保存并开始分析", exact=True).click()
    expect(dialog).not_to_be_visible()
    expect(page.get_by_role("alert").filter(has_text="统计范围已变化")).to_be_visible()
    assert fixture.configured and not fixture.analysis_calls
    assert not errors, errors
    page.close()

    # Provider errors are immediately visible without expanding the group.
    fixture, page, errors = open_dashboard(browser)
    fixture.fail_analysis = True
    page.get_by_role("button", name="配置密钥并分析", exact=True).click()
    dialog = page.get_by_role("dialog", name="DeepSeek 设置")
    fill_key(dialog)
    dialog.get_by_role("button", name="保存并开始分析", exact=True).click()
    expect(page.get_by_role("alert").filter(has_text="fixture temporary failure").first).to_be_visible()
    assert not errors, errors
    page.close()

    browser.close()
    print("Passed: configure-and-analyze resumes selection, direct saves stay local, close clears intent, changed scope cancels continuation, failures are visible")
