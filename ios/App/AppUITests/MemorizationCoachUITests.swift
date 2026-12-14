import XCTest

final class MemorizationCoachUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    private func dismissSystemPermissionIfPresent() {
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let alert = springboard.alerts.firstMatch
        if alert.exists {
            for label in ["Autoriser", "Allow", "OK", "Autoriser lors de l’utilisation"] {
                let btn = alert.buttons[label]
                if btn.exists {
                    NSLog("[UITEST] DISMISSING_SYSTEM_ALERT label=%@", label)
                    btn.tap()
                    return
                }
            }
        }
    }

    private func findButton(_ app: XCUIApplication, matching labels: [String], timeout: TimeInterval = 10) -> XCUIElement? {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            dismissSystemPermissionIfPresent()
            for label in labels {
                let btn = app.buttons[label].firstMatch
                if btn.exists { return btn }
                let menuItem = app.menuItems[label].firstMatch
                if menuItem.exists { return menuItem }
                let byText = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", label)).firstMatch
                if byText.exists { return byText }
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.3))
        }
        return nil
    }

    private func currentAyahFromRef(_ label: String) -> Int? {
        guard let open = label.lastIndex(of: "("),
              let close = label.lastIndex(of: ")"),
              open < close else { return nil }
        let inside = label[label.index(after: open)..<close].trimmingCharacters(in: .whitespaces)
        return Int(inside)
    }

    private func safeReadout(_ app: XCUIApplication, surahPrefix: String, maxCheckAyah: Int = 10) -> (text: String, ayah: Int?, micListeningInCorrection: Bool) {
        // Read a single snapshot. The correction disappears while the coach
        // resumes, so separate lookups can fail between exists and label.
        guard let snapshot = try? app.snapshot() else { return ("", nil, false) }
        var pending = snapshot.children
        var texts: [any XCUIElementSnapshot] = []
        while let node = pending.popLast() {
            if node.elementType == .staticText { texts.append(node) }
            pending.append(contentsOf: node.children)
        }

        var parts: [String] = []
        var micInCorrection = texts.contains { $0.identifier == "coach-retry-ready" }
        if let diagnosis = texts.first(where: { $0.identifier.hasPrefix("coach-diagnosis-") }) {
            parts += [diagnosis.identifier, diagnosis.label]
            if let detail = texts.first(where: { $0.identifier == "coach-specific-instruction" }) {
                parts.append(detail.label)
                if let evidence = detail.value as? String, !evidence.isEmpty { parts.append(evidence) }
            }
        }

        let current = texts.first(where: { $0.identifier == "coach-current-verse" })
        var ayah = current.flatMap { currentAyahFromRef($0.label) }
        if ayah == nil {
            ayah = (1...maxCheckAyah).first { a in
                texts.contains { $0.label.localizedCaseInsensitiveContains("\(surahPrefix)\(a))") }
            }
        }
        if let ayah { parts.append("\(surahPrefix)\(ayah))") }
        if let trace = current?.value as? String, !trace.isEmpty,
           ProcessInfo.processInfo.environment["QC_VOICE_TRACE"] == "1" {
            parts.append("settled=" + trace)
        }

        for keyword in [
            "Mot omis", "Faute", "Lettre incorrecte", "Voyelle", "Qalqala", "Madd", "Chadda",
            "Relis cette partie", "Répète le mot", "Écoute la prononciation", "Réouverture", "Mot validé", "Bilan de la séance", "Audio indisponible"
        ] where texts.contains(where: { $0.label.localizedCaseInsensitiveContains(keyword) }) {
            parts.append(keyword)
            if keyword == "Relis cette partie" || keyword == "Audio indisponible" { micInCorrection = true }
        }
        return (parts.joined(separator: " | "), ayah, micInCorrection)
    }

    private func safeTap(_ element: XCUIElement) {
        let frame = element.frame
        if !frame.isEmpty && frame.width > 1 && frame.height > 1 {
            element.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        } else {
            element.tap()
        }
    }

    private func attachScreenshot(_ name: String) {
        let shot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: shot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func testOpenTeacherAndMonitorLive() throws {
        let env = ProcessInfo.processInfo.environment
        let startPath = env["QC_START_PATH"] ?? "/hifdh?surah=97&ayah=1"
        let holdSeconds = TimeInterval(env["QC_HOLD_SECONDS"] ?? "42") ?? 42
        let mode = env["QC_MODE"] ?? "teacher"
        let surahPrefix = env["QC_SURAH_PREFIX"] ?? "Al-Qadr ("
        let expectCorrection = env["QC_EXPECT_CORRECTION"] == "1"
        let expectMinCorrections = Int(env["QC_EXPECT_MIN_CORRECTIONS"] ?? "0") ?? 0
        let expectAyah = env["QC_EXPECT_AYAH"]
        let openMistakes = env["QC_OPEN_MISTAKES"] == "1"
        let dismissFirst = env["QC_DISMISS_FIRST"] == "1"

        let app = XCUIApplication()
        app.launchArguments = ["-qcStartPath", startPath]
        if env["QC_VOICE_TRACE"] == "1" { app.launchEnvironment["QC_VOICE_TRACE"] = "1" }

        app.launch()
        NSLog("[UITEST] APP_LAUNCHED path=%@", startPath)

        let targetLabels: [String] = {
            switch mode {
            case "track": return ["Suivi de lecture", "Read tracking", "تتبع القراءة"]
            case "hifdh": return ["Révision du Hifdh", "Hifdh Review", "مراجعة الحفظ"]
            case "exam": return ["Bilan sans coupure", "Non-stop Exam", "تقييم بلا توقف"]
            default: return ["Maître Coranique", "Quran Teacher", "المعلم القرآني"]
            }
        }()
        let micLabels = ["Choisir un mode de récitation", "Choose recitation mode", "اختر وضع التلاوة"]

        // Support BOTH plain mode (tap mic -> floating 5-mode menu) AND Duo desk/book mode (5-mode menu already inline!)
        var modeButton: XCUIElement? = nil
        let entryDeadline = Date().addingTimeInterval(20)
        while Date() < entryDeadline {
            dismissSystemPermissionIfPresent()
            if mode == "teacher" {
                let start = app.buttons["Commencer la récitation"].firstMatch
                if start.exists && app.buttons["Maître"].exists {
                    modeButton = start
                    break
                }
                let recite = app.buttons["Réciter"].firstMatch
                if !start.exists && recite.exists { safeTap(recite); continue }
            }
            if let inlineMode = findButton(app, matching: targetLabels, timeout: 0.4) {
                NSLog("[UITEST] INLINE_DUO_MENU_DETECTED")
                attachScreenshot("01_mushaf_duo_inline")
                modeButton = inlineMode
                break
            }
            if let micButton = findButton(app, matching: micLabels, timeout: 0.4) {
                attachScreenshot("01_mushaf_idle")
                safeTap(micButton)
                modeButton = findButton(app, matching: targetLabels, timeout: 8)
                attachScreenshot("02_mode_popover")
                break
            }
        }

        XCTAssertNotNil(modeButton, "Recitation mode button should appear on /hifdh (floating or inline)")
        if let btn = modeButton {
            safeTap(btn)
        }

        // Wait for the active listening bar ("Arrêter" / "Stop" / "إيقاف")
        let stopLabels = ["Arrêter", "Stop", "إيقاف"]
        let startLabels = ["Commencer la récitation", "Start reciting", "ابدأ التلاوة", "Réessayer", "Try again"]
        let readyDeadline = Date().addingTimeInterval(40)
        var stopBtn: XCUIElement? = nil
        var tappedManualStart = false

        while Date() < readyDeadline {
            dismissSystemPermissionIfPresent()
            for label in stopLabels {
                let candidate = app.buttons[label].firstMatch
                if candidate.exists {
                    stopBtn = candidate
                    break
                }
            }
            if stopBtn != nil { break }

            if !tappedManualStart {
                for startLabel in startLabels {
                    let startBtn = app.buttons[startLabel].firstMatch
                    if startBtn.exists && startBtn.isEnabled {
                        NSLog("[UITEST] TAPPING_INTRO_START label=%@", startLabel)
                        safeTap(startBtn)
                        tappedManualStart = true
                        break
                    }
                }
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.35))
        }

        XCTAssertNotNil(stopBtn, "Active green listening bar should appear once QuranLab is ready")
        attachScreenshot("03_listening_ready")
        NSLog("[UITEST] READY_FOR_AUDIO mode=%@", mode)

        // Monitor live state transitions while external Mac audio plays
        let end = Date().addingTimeInterval(holdSeconds)
        var lastState = ""
        var lastReadout = ""
        var correctionCount = 0
        var resumeCount = 0
        var sawSummary = false
        var maxAyahSeen = 1
        var shotIndex = 4
        var lastMicPromptedInCorr = false

        while Date() < end {
            let hasSkip = app.buttons["Passer"].exists || app.buttons["Skip"].exists || app.buttons["تخطي"].exists
            let hasStop = stopLabels.contains { app.buttons[$0].exists }
            let hasSummary = app.staticTexts["Séance enregistrée"].exists || app.buttons["Terminer"].exists || app.buttons["Done"].exists || app.buttons["تم"].exists

            let currentState: String
            if hasSummary {
                currentState = "SUMMARY"
                sawSummary = true
            } else if hasSkip {
                currentState = "CORRECTION"
                if lastState != "CORRECTION" {
                    correctionCount += 1
                    lastMicPromptedInCorr = false
                }
            } else if hasStop {
                currentState = "LISTENING"
                if lastState == "CORRECTION" {
                    resumeCount += 1
                }
                lastMicPromptedInCorr = false
            } else {
                currentState = "OTHER"
            }

            let info = safeReadout(app, surahPrefix: surahPrefix)
            if let a = info.ayah, a > maxAyahSeen {
                maxAyahSeen = a
            }

            if currentState == "CORRECTION" && info.micListeningInCorrection && !lastMicPromptedInCorr {
                lastMicPromptedInCorr = true
                NSLog("[UITEST] CORRECTION_MIC_READY count=%d readout=%@", correctionCount, info.text)
            } else if currentState == "CORRECTION" && !info.micListeningInCorrection {
                lastMicPromptedInCorr = false
            }

            if currentState != lastState || info.text != lastReadout {
                NSLog("[UITEST] STATE=%@ (prev=%@) corr=%d resume=%d maxAyah=%d readout=%@",
                      currentState, lastState, correctionCount, resumeCount, maxAyahSeen, info.text)
                if currentState != lastState {
                    attachScreenshot(String(format: "%02d_state_%@", shotIndex, currentState.lowercased()))
                    shotIndex += 1
                    lastState = currentState
                }
                lastReadout = info.text
                if hasSummary { break }
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.35))
        }

        // If still listening, tap Stop to verify Session Summary
        if !sawSummary, let stop = findButton(app, matching: stopLabels, timeout: 2) {
            NSLog("[UITEST] TAPPING_STOP")
            safeTap(stop)
            if mode == "teacher" && app.staticTexts["Séance enregistrée"].waitForExistence(timeout: 3) {
                sawSummary = true
                attachScreenshot("teacher_session_saved")
            }
            let doneBtn = findButton(app, matching: ["Terminer", "Done", "تم"], timeout: 6)
            if doneBtn != nil {
                sawSummary = true
                attachScreenshot(String(format: "%02d_summary", shotIndex))
                shotIndex += 1
            }
        }

        // Optionally expand the Erreurs list inside the Session Summary
        if sawSummary && openMistakes {
            let errBtn = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS[c] 'Erreurs'")).firstMatch
            if errBtn.exists {
                safeTap(errBtn)
                RunLoop.current.run(until: Date().addingTimeInterval(1.1))
                attachScreenshot(String(format: "%02d_summary_errors", shotIndex))
                NSLog("[UITEST] EXPANDED_SUMMARY_ERRORS")
                if dismissFirst {
                    let dismissBtn = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS[c] 'bien prononc'")).firstMatch
                    if dismissBtn.waitForExistence(timeout: 3) {
                        RunLoop.current.run(until: Date().addingTimeInterval(0.8))
                        safeTap(dismissBtn)
                        NSLog("[UITEST] TAPPED_DISMISS_MISTAKE")
                        RunLoop.current.run(until: Date().addingTimeInterval(1.8))
                    }
                }
            }
        }

        NSLog(
            "[UITEST] RESULT corrections=%d resumes=%d maxAyah=%d sawSummary=%@",
            correctionCount,
            resumeCount,
            maxAyahSeen,
            sawSummary ? "true" : "false"
        )

        if expectCorrection {
            XCTAssertGreaterThanOrEqual(correctionCount, 1, "Expected at least 1 correction")
            XCTAssertGreaterThanOrEqual(resumeCount, 1, "Expected automatic resume after correction")
        }
        if expectMinCorrections > 0 {
            XCTAssertGreaterThanOrEqual(correctionCount, expectMinCorrections, "Expected at least \(expectMinCorrections) corrections")
            XCTAssertGreaterThanOrEqual(resumeCount, expectMinCorrections, "Expected automatic resume after each correction")
        }
        if let expectedAyahStr = expectAyah, let expectedAyahNum = Int(expectedAyahStr) {
            XCTAssertGreaterThanOrEqual(maxAyahSeen, expectedAyahNum, "Expected auto-advance to at least ayah \(expectedAyahNum)")
        }
        XCTAssertTrue(sawSummary, "Expected Session Summary sheet to appear")
    }

    private func openLayoutSheet(_ app: XCUIApplication) -> Bool {
        if let direct = findButton(app, matching: ["Disposition", "Layout", "التخطيط"], timeout: 2) {
            direct.tap()
            return findButton(app, matching: ["Fermer", "Close", "إغلاق"], timeout: 4) != nil
        }
        guard let more = findButton(app, matching: ["Plus d’options", "More options", "خيارات إضافية"], timeout: 6) else {
            return false
        }
        more.tap()
        guard let layoutBtn = findButton(app, matching: ["Disposition", "Layout", "التخطيط"], timeout: 6) else {
            return false
        }
        layoutBtn.tap()
        RunLoop.current.run(until: Date().addingTimeInterval(0.4))
        return true
    }

    private func selectLayoutOption(_ app: XCUIApplication, label: String) -> Bool {
        let radio = app.webViews.radioButtons.matching(NSPredicate(format: "label CONTAINS[c] %@", label)).firstMatch
        if radio.waitForExistence(timeout: 3) {
            radio.tap()
            return true
        }
        let text = app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] %@", label)).firstMatch
        if text.waitForExistence(timeout: 3) {
            text.tap()
            return true
        }
        let any = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS[c] %@", label)).firstMatch
        if any.waitForExistence(timeout: 3) {
            any.tap()
            return true
        }
        return false
    }

    private func closeSheet(_ app: XCUIApplication) {
        if let closeBtn = findButton(app, matching: ["Fermer", "Close", "إغلاق"], timeout: 3) {
            closeBtn.tap()
            RunLoop.current.run(until: Date().addingTimeInterval(0.45))
        }
    }

    func testDuoPosturesAndEncreEtNuitMenu() throws {
        let app = XCUIApplication()
        app.launchArguments = ["-qcStartPath", "/hifdh?surah=97&ayah=1"]
        app.launch()

        // Wait for memorization page to load
        let ready = findButton(
            app,
            matching: [
                "Choisir un mode de récitation", "Choose recitation mode", "اختر وضع التلاوة",
                "Maître Coranique", "Quran Teacher", "المعلم القرآني"
            ],
            timeout: 20
        )
        XCTAssertNotNil(ready, "Memorization page should load on iPhone Duo")
        RunLoop.current.run(until: Date().addingTimeInterval(0.8))
        attachScreenshot("01_duo_initial")

        // If starting in plain mode, verify floating Encre & Nuit 5-mode popover
        if let mic = findButton(
            app,
            matching: ["Choisir un mode de récitation", "Choose recitation mode", "اختر وضع التلاوة"],
            timeout: 2
        ) {
            mic.tap()
            let teacher = findButton(app, matching: ["Maître Coranique", "Quran Teacher", "المعلم القرآني"], timeout: 5)
            XCTAssertNotNil(teacher, "Floating Encre & Nuit mode menu should open")
            RunLoop.current.run(until: Date().addingTimeInterval(0.4))
            attachScreenshot("02_duo_plain_menu")
            // Tap top area to close floating popover
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)).tap()
            RunLoop.current.run(until: Date().addingTimeInterval(0.4))
        }

        // Open Disposition sheet & capture
        XCTAssertTrue(openLayoutSheet(app), "Disposition sheet should open")
        RunLoop.current.run(until: Date().addingTimeInterval(0.5))
        attachScreenshot("03_duo_layout_sheet")

        // Switch to Pupitre (desk) and verify inline Encre & Nuit 5-mode menu in lower pane
        XCTAssertTrue(selectLayoutOption(app, label: "Pupitre"), "Should select Pupitre (desk)")
        RunLoop.current.run(until: Date().addingTimeInterval(0.4))
        closeSheet(app)
        let deskTeacher = findButton(app, matching: ["Maître Coranique", "Quran Teacher", "المعلم القرآني"], timeout: 5)
        XCTAssertNotNil(deskTeacher, "Inline Encre & Nuit 5-mode menu should appear directly in Pupitre (desk) lower pane")
        attachScreenshot("04_duo_desk_inline")

        // Switch to Landscape and check Contenu + outils (book)
        XCUIDevice.shared.orientation = .landscapeLeft
        RunLoop.current.run(until: Date().addingTimeInterval(1.0))
        attachScreenshot("05_duo_landscape_desk")

        if openLayoutSheet(app) {
            if selectLayoutOption(app, label: "Contenu + outils") {
                RunLoop.current.run(until: Date().addingTimeInterval(0.4))
                closeSheet(app)
                let bookTeacher = findButton(app, matching: ["Maître Coranique", "Quran Teacher", "المعلم القرآني"], timeout: 5)
                XCTAssertNotNil(bookTeacher, "Inline Encre & Nuit 5-mode menu should appear in Book (side-by-side) right pane")
                attachScreenshot("06_duo_book_inline")
            } else {
                closeSheet(app)
            }

            // Restore Automatique + check Landscape plain
            if openLayoutSheet(app) {
                _ = selectLayoutOption(app, label: "Automatique")
                RunLoop.current.run(until: Date().addingTimeInterval(0.4))
                closeSheet(app)
                attachScreenshot("07_duo_landscape_auto")
            }
        }

        // Restore Portrait
        XCUIDevice.shared.orientation = .portrait
        RunLoop.current.run(until: Date().addingTimeInterval(0.8))
    }
}
