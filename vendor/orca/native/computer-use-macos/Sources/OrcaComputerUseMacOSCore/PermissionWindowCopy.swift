import Foundation

public struct PermissionWindowCopy: Equatable, Sendable {
    public let windowTitle: String
    public let checkingTitle: String
    public let readyTitle: String
    public let enableTitle: String
    public let checkingSubtitle: String
    public let readySubtitle: String
    public let permissionSubtitle: String
    public let accessibilityTitle: String
    public let accessibilityDetail: String
    public let screenshotsTitle: String
    public let screenshotsDetail: String
    public let screenRecordingDescription: String
    public let allowButton: String
    public let doneButton: String
    public let dragWindowTitle: String
    public let dragAccessibilityInstruction: String
    public let dragScreenshotsInstruction: String
    public let closeButtonDescription: String

    public init(localeIdentifier: String?) {
        let normalized = (localeIdentifier ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
            .replacingOccurrences(of: "_", with: "-")
        if normalized == "zh" || normalized.hasPrefix("zh-cn") || normalized.hasPrefix("zh-hans") {
            self = Self.chinese
        } else if normalized == "ko" || normalized.hasPrefix("ko-") {
            self = Self.korean
        } else {
            self = Self.english
        }
    }

    private static let english = PermissionWindowCopy(
        windowTitle: "Enable ADE Computer Use",
        checkingTitle: "Checking Computer Use",
        readyTitle: "Computer Use is Ready",
        enableTitle: "Enable ADE Computer Use",
        checkingSubtitle: "Checking Accessibility and Screenshots.",
        readySubtitle: "ADE can use local apps when you ask.",
        permissionSubtitle: "Grant permissions so ADE can use apps when you ask.",
        accessibilityTitle: "Accessibility",
        accessibilityDetail: "Read and control app interfaces",
        screenshotsTitle: "Screenshots",
        screenshotsDetail: "Capture windows for visual state",
        screenRecordingDescription: "Screen Recording",
        allowButton: "Allow",
        doneButton: "Done",
        dragWindowTitle: "Drag ADE Computer Use",
        dragAccessibilityInstruction: "Drag ADE Computer Use into the list above to allow Accessibility.",
        dragScreenshotsInstruction: "Drag ADE Computer Use into the list above to allow Screenshots.",
        closeButtonDescription: "Close"
    )

    private static let korean = PermissionWindowCopy(
        windowTitle: "ADE Computer Use 켜기",
        checkingTitle: "권한을 확인하는 중",
        readyTitle: "화면 조작을 쓸 수 있습니다",
        enableTitle: "ADE Computer Use 켜기",
        checkingSubtitle: "손쉬운 사용과 화면 기록을 확인합니다.",
        readySubtitle: "시키시면 ADE 가 이 맥의 앱을 다룰 수 있습니다.",
        permissionSubtitle: "시키신 때에 앱을 다룰 수 있게 권한을 허락해 주세요.",
        accessibilityTitle: "손쉬운 사용",
        accessibilityDetail: "앱 화면을 읽고 조작합니다",
        screenshotsTitle: "화면 기록",
        screenshotsDetail: "창의 모습을 찍습니다",
        screenRecordingDescription: "화면 기록",
        allowButton: "허락",
        doneButton: "완료",
        dragWindowTitle: "ADE Computer Use 끌어 넣기",
        dragAccessibilityInstruction: "ADE Computer Use 를 위 목록에 끌어 넣어 손쉬운 사용을 허락해 주세요.",
        dragScreenshotsInstruction: "ADE Computer Use 를 위 목록에 끌어 넣어 화면 기록을 허락해 주세요.",
        closeButtonDescription: "닫기"
    )

    private static let chinese = PermissionWindowCopy(
        windowTitle: "启用 Orca 计算机使用功能",
        checkingTitle: "正在检查计算机使用权限",
        readyTitle: "计算机使用功能已就绪",
        enableTitle: "启用 Orca 计算机使用功能",
        checkingSubtitle: "正在检查辅助功能和屏幕截图权限",
        readySubtitle: "当你提出要求时，Orca 可以使用本地应用",
        permissionSubtitle: "授予权限，以便 Orca 在你提出要求时使用应用",
        accessibilityTitle: "辅助功能",
        accessibilityDetail: "读取并控制应用界面",
        screenshotsTitle: "屏幕截图",
        screenshotsDetail: "捕获窗口以识别视觉状态",
        screenRecordingDescription: "屏幕录制",
        allowButton: "允许",
        doneButton: "完成",
        dragWindowTitle: "拖入 ADE Computer Use",
        dragAccessibilityInstruction: "将 ADE Computer Use 拖入上方列表以允许辅助功能",
        dragScreenshotsInstruction: "将 ADE Computer Use 拖入上方列表以允许屏幕截图",
        closeButtonDescription: "关闭"
    )

    private init(
        windowTitle: String,
        checkingTitle: String,
        readyTitle: String,
        enableTitle: String,
        checkingSubtitle: String,
        readySubtitle: String,
        permissionSubtitle: String,
        accessibilityTitle: String,
        accessibilityDetail: String,
        screenshotsTitle: String,
        screenshotsDetail: String,
        screenRecordingDescription: String,
        allowButton: String,
        doneButton: String,
        dragWindowTitle: String,
        dragAccessibilityInstruction: String,
        dragScreenshotsInstruction: String,
        closeButtonDescription: String
    ) {
        self.windowTitle = windowTitle
        self.checkingTitle = checkingTitle
        self.readyTitle = readyTitle
        self.enableTitle = enableTitle
        self.checkingSubtitle = checkingSubtitle
        self.readySubtitle = readySubtitle
        self.permissionSubtitle = permissionSubtitle
        self.accessibilityTitle = accessibilityTitle
        self.accessibilityDetail = accessibilityDetail
        self.screenshotsTitle = screenshotsTitle
        self.screenshotsDetail = screenshotsDetail
        self.screenRecordingDescription = screenRecordingDescription
        self.allowButton = allowButton
        self.doneButton = doneButton
        self.dragWindowTitle = dragWindowTitle
        self.dragAccessibilityInstruction = dragAccessibilityInstruction
        self.dragScreenshotsInstruction = dragScreenshotsInstruction
        self.closeButtonDescription = closeButtonDescription
    }
}
