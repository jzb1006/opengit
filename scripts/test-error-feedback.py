"""After npm run build, run with Python Playwright and its Chromium browser."""
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright


dist = Path(__file__).resolve().parents[1] / "dist"
initial = "/fixture/first"
selection = None
commit_error = "hook rejected"
refresh_error = None


def invoke(command, args=None):
    if command == "launch_path":
        return initial
    if command == "plugin:dialog|open":
        return selection
    if command == "open_repo":
        path = args["path"]
        if refresh_error:
            raise ValueError(refresh_error)
        return dict(root=path, branch="main", reference="refs/heads/main", head=None,
                    files=[dict(path="sample.txt", staged="added", unstaged=None, renamedFrom=None)],
                    email=None, indexToken="reviewed", tracking=None)
    if command == "commit_reviewed":
        if commit_error:
            raise ValueError(commit_error)
        return None
    if command == "log_refs":
        return []
    if command == "log_page":
        return dict(rows=[], more=False)
    raise AssertionError(command)


with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    page = browser.new_page()
    page.route("http://opengit.test/**", lambda route: route.fulfill(
        path=dist / (urlparse(route.request.url).path.lstrip("/") or "index.html")))
    page.expose_function("invokeFixture", invoke)
    page.add_init_script("""window.readCount = 0;
        window.__TAURI_INTERNALS__ = {invoke: async (command, args) => {
            const result = await window.invokeFixture(command, args);
            if (command === 'open_repo') window.readCount++;
            return result;
        }};""")
    page.goto("http://opengit.test/")
    page.get_by_role("navigation").get_by_role("button", name="工作区").click()
    field = page.get_by_label("提交说明")
    banner = page.get_by_role("alert").filter(has_text="hook rejected")
    refresh = page.get_by_label("刷新仓库")

    def submit():
        page.get_by_role("button", name="提交已暂存的 1 个文件").click()
        page.get_by_role("dialog").get_by_role("button", name="提交", exact=True).click()

    def focus_refresh():
        count = page.evaluate("window.readCount")
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        page.wait_for_function("(old) => window.readCount > old", arg=count)
        expect(refresh).to_be_enabled()

    field.fill("keep this draft")
    submit()
    expect(banner).to_be_visible()
    focus_refresh()
    expect(banner).to_be_visible()
    expect(field).to_have_value("keep this draft")
    refresh_error = "cannot read repository"
    refresh.click()
    read_error = page.get_by_role("alert").filter(has_text=refresh_error)
    expect(read_error).to_be_visible()
    expect(banner).to_be_visible()
    refresh_error = None
    refresh.click()
    expect(read_error).to_have_count(0)
    expect(banner).to_be_visible()
    page.get_by_role("button", name="打开仓库", exact=True).click()
    expect(banner).to_be_visible()
    commit_error = None
    submit()
    expect(banner).to_have_count(0)
    expect(field).to_have_value("")
    commit_error = "hook rejected"
    field.fill("second draft")
    submit()
    expect(banner).to_be_visible()
    banner.get_by_label("关闭错误").click()
    focus_refresh()
    expect(banner).to_have_count(0)
    submit()
    expect(banner).to_be_visible()
    selection = "/fixture/other"
    page.get_by_role("button", name="打开仓库", exact=True).click()
    expect(page.locator(".footpath")).to_have_text(selection)
    expect(banner).to_have_count(0)
    browser.close()
    print("Passed: focus refresh, manual refresh failure and recovery, cancelled open, retry, dismiss, repository switch")
