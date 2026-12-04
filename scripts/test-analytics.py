"""Build first, then run with Python Playwright and Chromium. No external API calls."""
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

dist = Path(__file__).resolve().parents[1] / "dist"
today = datetime.now().astimezone().replace(hour=0, minute=0, second=0, microsecond=0)
root = "/fixture/analytics"
configured = False
query_error = False
fail_bo = True
cancelled = set()
analysis_calls = []


def changed(added, deleted=0, **extra):
    return dict(path="src/app.ts", old=None, added=added, deleted=deleted,
                binary=False, category="code", excluded=False, **extra)


def commit(number, day, hour, author="Ada", files=None, parents=None):
    return dict(id=f"{number:040x}", parents=parents or ["f" * 40], subject=f"Implement change {number}",
                author=author, email=author.lower() + "@example.test",
                time=int((today + timedelta(days=day, hours=hour)).timestamp()),
                files=files if files is not None else [changed(10, 2)])


commits = [commit(1, -1, 9), commit(2, -1, 10, files=[changed(3, 1)]),
           commit(3, 0, 11, files=[changed(4, 4)]),
           commit(4, -1, 14, "Bo", [dict(changed(5), path="tests/app.test.ts", category="test")]),
           commit(5, 0, 12, files=[], parents=["1" * 40, "2" * 40])]


def invoke(command, args=None):
    global configured, fail_bo
    args = args or {}
    if command == "launch_path":
        return root
    if command == "open_repo":
        return dict(root=root, branch="main", reference="refs/heads/main", head="a" * 40,
                    files=[], email="ada@example.test", indexToken=None, tracking=None)
    if command == "log_refs":
        return [dict(name="main", tip="a" * 40, kind="local")]
    if command == "log_page":
        return dict(rows=[], more=False)
    if command == "analytics_query":
        if query_error:
            raise ValueError("fixture statistics unavailable")
        query = args["query"]
        rows = [c for c in commits if query["since"] <= c["time"] < query["until"]]
        return dict(commits=rows, shallow=False, warnings=[], scanned=len(rows))
    if command in ("ai_status", "ai_configure", "ai_forget"):
        if command == "ai_configure":
            assert args["apiKey"] == "sk-fixture-only-key"
            configured = True
        if command == "ai_forget":
            configured = False
        return dict(configured=configured, persistent=False, model="deepseek-flash", ruleVersion="git-effort-v2")
    if command == "ai_test":
        assert configured
        return None
    if command == "ai_cancel":
        cancelled.add(args["requestId"])
        return None
    if command == "ai_analyze":
        assert configured
        analysis_calls.append(args)
        if args["requestId"] in cancelled:
            raise ValueError("analysis cancelled")
        if f"{4:040x}" in args["ids"] and fail_bo:
            fail_bo = False
            raise ValueError("fixture temporary failure")
        result = dict(key=":".join(args["ids"]), model="deepseek-flash", ruleVersion="git-effort-v2",
                    analyzedAt=int(today.timestamp()), cached=False, points=3,
                    difficulty="medium", kind="feature", summary="完善状态处理并补充验证",
                    factors=(dict(logic=4, scope=4, risk=4, validation=4) if f"{4:040x}" in args["ids"] else dict(logic=3, scope=2, risk=3, validation=3)),
                    evidence=[dict(path="src/app.ts", reason="处理可见状态转换")],
                    confidence="medium", limitations=["未执行实际测试"], tokens=100,
                    analyzedFiles=sum(len(c["files"]) for c in commits if c["id"] in args["ids"]), omittedFiles=0,
                    analyzedLines=sum(f["added"] + f["deleted"] for c in commits if c["id"] in args["ids"] for f in c["files"]), omittedLines=0)
        if f"{4:040x}" in args["ids"]:
            result["ruleVersion"] = "git-effort-v1"
        else:
            result["evaluation"] = "这组改动完善了状态处理，投入集中在分支逻辑和边界验证。建议覆盖异常状态的回归场景。"
        return result
    if command == "log_detail":
        return dict(body="Fixture commit", email="ada@example.test", parent="f" * 40,
                    files=[dict(status="M", path="src/app.ts", old=None)])
    if command == "log_patch":
        return dict(text="diff --git a/src/app.ts b/src/app.ts\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1 +1 @@\n-old\n+new\n", truncated=False)
    raise AssertionError(command)


with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    page = browser.new_page(viewport=dict(width=1360, height=900))
    errors = []
    page.on("pageerror", lambda error: (errors.append(str(error)), print("PAGE ERROR:", error, flush=True)))
    page.route("http://opengit.test/**", lambda route: route.fulfill(
        path=dist / (urlparse(route.request.url).path.lstrip("/") or "index.html")))
    page.expose_function("invokeFixture", invoke)
    page.add_init_script("""window.analysisDelay = 0;
        window.__TAURI_INTERNALS__ = {invoke: async (command, args) => {
            if (command === 'ai_analyze' && window.analysisDelay)
                await new Promise(resolve => setTimeout(resolve, window.analysisDelay));
            return window.invokeFixture(command, args);
        }};""")
    page.goto("http://opengit.test/")
    page.get_by_role("navigation").get_by_role("button", name="贡献统计").click()
    expect(page.get_by_role("heading", name="研发贡献仪表盘")).to_be_visible()
    expect(page.locator(".gradientViolet > strong")).to_have_text("29")
    expect(page.locator(".analyticsTeamTable tbody tr")).to_have_count(2)
    for label in ("小时", "每周", "每月", "每日"):
        page.get_by_role("button", name=label, exact=True).click()
        expect(page.locator(".gradientViolet > strong")).to_have_text("29")
    page.get_by_label("比较成员", exact=True).check()
    page.get_by_label("趋势指标").select_option("commits")

    page.get_by_role("button", name="DeepSeek 设置", exact=True).click()
    dialog = page.get_by_role("dialog", name="DeepSeek 设置")
    dialog.get_by_label("API Key", exact=True).fill("sk-fixture-only-key")
    dialog.get_by_role("button", name="保存配置").click()
    expect(dialog.get_by_text("配置已保存。", exact=True)).to_be_visible()
    dialog.get_by_role("button", name="测试连接").click()
    expect(dialog.get_by_text("连接成功，当前密钥可用。", exact=True)).to_be_visible()
    assert not page.evaluate("JSON.stringify(localStorage).includes('sk-fixture-only-key')")
    dialog.get_by_role("button", name="关闭", exact=True).click()

    page.get_by_role("button", name="开始分析 · 3 组", exact=True).click()
    expect(page.get_by_role("status").filter(has_text="分析结束。")).to_contain_text("失败 1 组")
    expect(page.locator(".gradientBlue > strong")).to_have_text("55/100")
    page.get_by_role("button", name="重试失败项", exact=True).click()
    expect(page.locator(".gradientBlue > strong")).to_have_text("63.3/100")
    expect(page.locator(".analyticsFactorCard")).to_have_count(4)
    page.locator(".analyticsGroupToggle").first.click()
    expect(page.locator(".analysisEvaluation").first).to_contain_text("建议覆盖异常状态")
    page.locator(".analysisEvaluation").first.scroll_into_view_if_needed()
    page.screenshot(path="/private/tmp/opengit-ai-evaluation.png", full_page=True)
    count = len(analysis_calls)
    for label in ("小时", "每周", "每月", "每日"):
        page.get_by_role("button", name=label, exact=True).click()
        expect(page.locator(".gradientBlue > strong")).to_have_text("63.3/100")
    assert len(analysis_calls) == count

    # The hidden dashboard stays mounted when switching application tabs.
    page.get_by_role("navigation").get_by_role("button", name="工作区").click()
    page.get_by_role("navigation").get_by_role("button", name="贡献统计").click()
    expect(page.locator(".gradientBlue > strong")).to_have_text("63.3/100")
    page.locator(".analyticsMember").filter(has_text="Bo").click()
    expect(page.locator(".analyticsTeamTable tbody tr")).to_have_count(1)
    expect(page.locator(".gradientViolet > strong")).to_have_text("5")
    expect(page.locator(".gradientBlue > strong")).to_have_text("80/100")
    expect(page.locator(".analysisEvaluation").first).to_contain_text("重新分析")
    expect(page.locator(".memberEvaluationItem")).to_have_count(1)
    expect(page.locator(".memberEvaluationItem").first).to_contain_text("重新分析")
    page.get_by_role("button", name="恢复全部成员", exact=True).click()
    expect(page.locator(".gradientViolet > strong")).to_have_text("29")
    page.get_by_label("趋势指标").select_option("difficulty")
    expect(page.locator(".gradientBlue > strong")).to_have_text("63.3/100")
    assert len(analysis_calls) == count

    # Score drill-down follows the last commit of each group, while raw changes
    # still reveal groups containing any commit in the selected hour.
    original_from = page.get_by_label("开始日期", exact=True).input_value()
    original_to = page.get_by_label("结束日期", exact=True).input_value()
    yesterday = (today - timedelta(days=1)).strftime("%Y-%m-%d")
    page.get_by_label("开始日期", exact=True).fill(yesterday)
    page.get_by_label("结束日期", exact=True).fill(yesterday)
    expect(page.locator(".gradientBlue > strong")).to_have_text("67.5/100")
    page.get_by_role("button", name="小时", exact=True).click()
    slider = page.get_by_role("slider", name="选择时段", exact=True)
    slider.focus()
    slider.press("Home")
    for _ in range(9):
        slider.press("ArrowRight")
    expect(page.locator(".analyticsChartHint")).to_contain_text("未分析")
    expect(page.locator(".analyticsGroup")).to_have_count(0)
    slider.press("ArrowRight")
    expect(page.locator(".analyticsGroup")).to_have_count(1)
    expect(page.locator(".analyticsChartHint")).to_contain_text("55")
    slider.press("ArrowLeft")
    page.get_by_label("趋势指标").select_option("effective")
    expect(page.locator(".analyticsGroup")).to_have_count(1)
    page.get_by_role("button", name="清除时段筛选", exact=True).click()
    page.get_by_label("开始日期", exact=True).fill(original_from)
    page.get_by_label("结束日期", exact=True).fill(original_to)
    page.get_by_role("button", name="每日", exact=True).click()
    page.get_by_label("趋势指标").select_option("difficulty")
    expect(page.locator(".gradientBlue > strong")).to_have_text("63.3/100")
    assert len(analysis_calls) == count

    # Cancellation stops later groups, keeps the prior successful results and allows retry.
    page.evaluate("window.analysisDelay = 400")
    page.get_by_role("button", name="开始分析 · 3 组", exact=True).click()
    page.get_by_role("button", name="取消分析", exact=True).click()
    expect(page.get_by_role("status").filter(has_text="已取消后续分析")).to_be_visible()
    assert cancelled
    expect(page.locator(".gradientBlue > strong")).to_have_text("63.3/100")
    page.evaluate("window.analysisDelay = 0")
    page.get_by_role("button", name="重试失败项", exact=True).click()
    expect(page.locator(".gradientBlue > strong")).to_have_text("63.3/100")

    # Query errors are recoverable without losing key settings.
    query_error = True
    page.get_by_label("日期范围", exact=True).select_option("7")
    expect(page.get_by_role("alert").filter(has_text="fixture statistics unavailable")).to_be_visible()
    query_error = False
    page.get_by_role("button", name="重试读取", exact=True).click()
    expect(page.locator(".gradientViolet > strong")).to_have_text("29")
    page.screenshot(path="/private/tmp/opengit-analytics-dashboard.png", full_page=True)
    page.set_viewport_size(dict(width=740, height=650))
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "page overflows at minimum desktop width"
    page.locator(".analyticsMember").filter(has_text="Ada").click()
    page.get_by_label("选择当前全部改动组", exact=True).check()
    page.get_by_role("button", name="合并所选", exact=True).click()
    expect(page.locator(".analyticsGroup")).to_have_count(1)
    page.get_by_label("选择当前全部改动组", exact=True).check()
    page.get_by_role("button", name="拆成单提交", exact=True).click()
    expect(page.locator(".analyticsGroup")).to_have_count(3)
    page.get_by_role("button", name="恢复全部成员", exact=True).click()
    page.get_by_role("button", name="身份归并", exact=True).click()
    alias_dialog = page.get_by_role("dialog", name="归并成员身份")
    alias_dialog.locator("select").nth(0).select_option("bo@example.test")
    alias_dialog.locator("select").nth(1).select_option("ada@example.test")
    alias_dialog.get_by_role("button", name="归并身份", exact=True).click()
    expect(page.locator(".analyticsTeamTable tbody tr")).to_have_count(1)
    alias_dialog.get_by_role("button", name="关闭", exact=True).click()
    page.get_by_role("button", name="DeepSeek 设置", exact=True).click()
    dialog.get_by_role("button", name="清除密钥", exact=True).click()
    expect(dialog.get_by_text("已清除 API Key。", exact=True)).to_be_visible()
    dialog.get_by_role("button", name="关闭", exact=True).click()
    assert not errors, errors
    browser.close()
    print("Passed: grains, member filter, API key settings, AI retry/cancel, tab persistence, query recovery, group splitting/merging, aliases and responsive layout")
