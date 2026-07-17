"""Voice2Text desktop application entry point."""

from __future__ import annotations

import sys
from pathlib import Path

from PyQt6.QtGui import QFont
from PyQt6.QtWidgets import QApplication

APP_DIR = Path(__file__).resolve().parent
if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))

from ui.main_window import MainWindow  # noqa: E402

STYLESHEET = """
QMainWindow, QWidget {
    background-color: #12121f;
    color: #e8e8f0;
    font-family: "Segoe UI", system-ui, sans-serif;
    font-size: 13px;
}

#header, #footer {
    background: rgba(255, 255, 255, 0.03);
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}

#footer {
    border-bottom: none;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
}

#subtitle, #hint {
    color: #888;
    font-size: 11px;
}

#statusBadge {
    font-size: 11px;
    padding: 3px 10px;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.08);
    color: #999;
}

#statusBadge[active="true"] {
    background: rgba(76, 175, 80, 0.2);
    color: #81c784;
}

#briefGroup {
    margin: 12px;
    padding: 10px;
    border: 1px solid rgba(255, 193, 7, 0.22);
    border-radius: 8px;
    background: rgba(255, 193, 7, 0.08);
}

#briefSaved {
    color: #81c784;
    font-size: 11px;
}

#briefUnsaved {
    color: #ffb74d;
    font-size: 11px;
}

QLineEdit, QTextEdit, QComboBox {
    background: rgba(0, 0, 0, 0.25);
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 6px;
    padding: 6px 8px;
    color: #e8e8f0;
}

QLineEdit:focus, QTextEdit:focus, QComboBox:focus {
    border-color: rgba(100, 181, 246, 0.6);
}

QPushButton {
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 6px;
    padding: 6px 14px;
    color: #e8e8f0;
}

QPushButton:hover {
    background: rgba(255, 255, 255, 0.14);
}

QPushButton:disabled {
    color: #666;
    background: rgba(255, 255, 255, 0.04);
}

#primaryBtn {
    background: rgba(76, 175, 80, 0.25);
    border-color: rgba(76, 175, 80, 0.4);
}

#primaryBtn:hover {
    background: rgba(76, 175, 80, 0.35);
}

#dangerBtn {
    background: rgba(244, 67, 54, 0.2);
    border-color: rgba(244, 67, 54, 0.35);
}

#answerBtn {
    background: rgba(100, 181, 246, 0.2);
    border-color: rgba(100, 181, 246, 0.35);
}

#answerQuestion {
    color: #aaa;
    font-size: 12px;
    font-style: italic;
}

#answerText {
    color: #e8e8f0;
    font-size: 14px;
    padding: 4px 0;
}

#answerRomaji {
    color: #b0bec5;
    font-size: 12px;
    font-style: italic;
    padding: 0 0 4px 0;
}

QGroupBox {
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 8px;
    margin-top: 8px;
    padding: 10px;
}

QGroupBox::title {
    subcontrol-origin: margin;
    left: 8px;
    padding: 0 4px;
    color: #aaa;
}

QScrollArea {
    background: transparent;
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 8px;
}

QScrollBar:vertical {
    background: transparent;
    width: 8px;
}

QScrollBar::handle:vertical {
    background: rgba(255, 255, 255, 0.15);
    border-radius: 4px;
    min-height: 24px;
}
"""


def main() -> int:
    app = QApplication(sys.argv)
    app.setApplicationName("Voice2Text")
    app.setStyle("Fusion")
    app.setFont(QFont("Segoe UI", 10))
    app.setStyleSheet(STYLESHEET)

    window = MainWindow()
    window.show()
    return app.exec()


if __name__ == "__main__":
    raise SystemExit(main())
