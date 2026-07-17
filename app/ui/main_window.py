"""Main application window."""

from __future__ import annotations

import re
import time
from datetime import datetime
from typing import Any

from PyQt6.QtCore import Qt, QTimer
from PyQt6.QtGui import QFont
from PyQt6.QtWidgets import (
    QComboBox,
    QFrame,
    QGroupBox,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QMainWindow,
    QMessageBox,
    QPushButton,
    QScrollArea,
    QSlider,
    QTextEdit,
    QVBoxLayout,
    QWidget,
)

from core.ai import warm_answer_cache
from core.meeting_logger import MeetingLogger
from core.profile_loader import MEETING_BRIEF_TITLE, load_profile_text
from core.archive_answer import is_valid_archive_answer
from core.locale_utils import (
    find_latest_answer_target,
    is_japanese_locale,
    normalize_for_compare,
    resolve_meeting_locale,
    should_auto_answer,
)
from core.romaji import extract_romaji_for_display, extract_streaming_romaji, parse_answer_sections
from core.qa_archive import QaArchive
from core.settings import AppSettings
from ui.settings_dialog import SettingsDialog
from workers.answer_worker import AnswerWorker
from workers.multi_speaker_worker import MultiSpeakerWorker

TranscriptLine = dict[str, str]

SPEAKER_COLORS = [
    "#81c784",
    "#64b5f6",
    "#ffb74d",
    "#ce93d8",
    "#4dd0e1",
    "#f06292",
    "#aed581",
    "#ff8a65",
]


def speaker_color(name: str, your_name: str = "You") -> str:
    if re.match(f"^{re.escape(your_name)}$", name.strip(), re.I):
        return "#81c784"
    idx = abs(hash(name.lower())) % len(SPEAKER_COLORS)
    return SPEAKER_COLORS[idx]


class TranscriptView(QScrollArea):
    def __init__(self, your_name: str = "You", parent=None) -> None:
        super().__init__(parent)
        self.your_name = your_name
        self.setWidgetResizable(True)
        self.setFrameShape(QFrame.Shape.NoFrame)
        self._container = QWidget()
        self._layout = QVBoxLayout(self._container)
        self._layout.setAlignment(Qt.AlignmentFlag.AlignTop)
        self._layout.setSpacing(8)
        self.setWidget(self._container)
        self._empty_label = QLabel("Click Start to begin transcribing.")
        self._empty_label.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self._empty_label.setStyleSheet("color: #666; padding: 40px 16px;")
        self._layout.addWidget(self._empty_label)
        self._last_widget: QWidget | None = None
        self._last_speaker: str | None = None

    def set_your_name(self, your_name: str) -> None:
        self.your_name = your_name or "You"

    def clear(self) -> None:
        while self._layout.count():
            item = self._layout.takeAt(0)
            if item.widget():
                item.widget().deleteLater()
        self._empty_label = QLabel("Click Start to begin transcribing.")
        self._empty_label.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self._empty_label.setStyleSheet("color: #666; padding: 40px 16px;")
        self._layout.addWidget(self._empty_label)
        self._last_widget = None
        self._last_speaker = None

    def append_line(self, speaker: str, text: str) -> None:
        if self._empty_label.isVisible() or self._layout.indexOf(self._empty_label) >= 0:
            self._empty_label.hide()
            self._layout.removeWidget(self._empty_label)

        speaker = speaker.strip() or "Unknown"
        same_speaker = self._last_speaker == speaker and self._last_widget is not None

        if same_speaker and self._last_widget:
            text_label = QLabel(text)
            text_label.setWordWrap(True)
            text_label.setStyleSheet("color: #e8e8f0; padding-left: 4px;")
            self._last_widget.layout().addWidget(text_label)
        else:
            block = QWidget()
            block_layout = QVBoxLayout(block)
            block_layout.setContentsMargins(0, 0, 0, 0)
            block_layout.setSpacing(2)

            color = speaker_color(speaker, self.your_name)
            meta = QLabel(
                f'{datetime.now().strftime("%H:%M:%S")}  '
                f'<span style="color: {color};">{speaker}</span>'
            )
            meta.setTextFormat(Qt.TextFormat.RichText)
            meta.setStyleSheet("font-size: 11px; color: #888;")

            text_label = QLabel(text)
            text_label.setWordWrap(True)
            text_label.setStyleSheet("color: #e8e8f0; padding-left: 4px;")

            block_layout.addWidget(meta)
            block_layout.addWidget(text_label)
            self._layout.addWidget(block)
            self._last_widget = block

        self._last_speaker = speaker
        QTimer.singleShot(0, self._scroll_to_bottom)

    def _scroll_to_bottom(self) -> None:
        bar = self.verticalScrollBar()
        bar.setValue(bar.maximum())


class MainWindow(QMainWindow):
    def __init__(self) -> None:
        super().__init__()
        self.setWindowTitle("Voice2Text")
        self.setMinimumSize(420, 640)
        self.resize(480, 720)

        self._store = AppSettings()
        self._settings = self._store.load_settings()
        self._brief = self._store.load_brief()
        self._ensure_brief_from_profile()
        self._brief_saved = bool(self._brief.get("content", "").strip())
        self._brief_dirty = False
        self._transcript: list[TranscriptLine] = []
        self._is_listening = False
        self._speech_worker: MultiSpeakerWorker | None = None
        self._answer_worker: AnswerWorker | None = None
        self._known_speakers: set[str] = set()
        self._recent_segments: list[tuple[str, str, float]] = []
        self._meeting_logger = MeetingLogger(self._store.config_dir)
        self._qa_archive = QaArchive(self._store.config_dir)
        self._auto_answer_timer = QTimer(self)
        self._auto_answer_timer.setSingleShot(True)
        self._auto_answer_timer.timeout.connect(self._run_pending_auto_answer)
        self._pending_auto_question: dict[str, str] | None = None
        self._last_answered_key = ""
        self._streaming_buffer = ""
        self._answer_gen = 0

        central = QWidget()
        self.setCentralWidget(central)
        root = QVBoxLayout(central)
        root.setContentsMargins(0, 0, 0, 0)
        root.setSpacing(0)

        root.addWidget(self._build_header())
        root.addWidget(self._build_brief_section(), stretch=0)
        root.addWidget(self._build_transcript_section(), stretch=1)
        root.addWidget(self._build_answer_section(), stretch=0)
        root.addWidget(self._build_manual_input(), stretch=0)
        root.addWidget(self._build_footer(), stretch=0)

        self._update_brief_status()
        self._update_controls()
        self._apply_answer_font_size(int(self._settings.get("answer_font_size") or 20))

    def _ensure_brief_from_profile(self) -> None:
        if self._brief.get("content", "").strip():
            return
        profile = load_profile_text(self._store.config_dir)
        if not profile:
            return
        self._brief = {
            "title": MEETING_BRIEF_TITLE,
            "content": profile,
            "updated_at": None,
        }
        self._store.save_brief(self._brief)
        self._brief_saved = True

    def _build_header(self) -> QWidget:
        header = QFrame()
        header.setObjectName("header")
        layout = QVBoxLayout(header)
        layout.setContentsMargins(16, 14, 16, 12)

        top = QHBoxLayout()
        title = QLabel("Voice2Text")
        title.setFont(QFont("Segoe UI", 14, QFont.Weight.DemiBold))
        top.addWidget(title)
        top.addStretch()
        self.status_label = QLabel("Idle")
        self.status_label.setObjectName("statusBadge")
        top.addWidget(self.status_label)
        layout.addLayout(top)

        self.subtitle_label = QLabel("Multi-speaker transcription with automatic diarization")
        self.subtitle_label.setObjectName("subtitle")
        layout.addWidget(self.subtitle_label)
        return header

    def _build_brief_section(self) -> QWidget:
        self.brief_group = QGroupBox("Meeting brief")
        self.brief_group.setObjectName("briefGroup")
        layout = QVBoxLayout(self.brief_group)

        header_row = QHBoxLayout()
        self.brief_status_label = QLabel("Not saved")
        self.brief_status_label.setObjectName("briefUnsaved")
        header_row.addStretch()
        header_row.addWidget(self.brief_status_label)
        self.brief_toggle_btn = QPushButton("▾")
        self.brief_toggle_btn.setFixedWidth(28)
        self.brief_toggle_btn.setFlat(True)
        self.brief_toggle_btn.clicked.connect(self._toggle_brief)
        header_row.addWidget(self.brief_toggle_btn)
        layout.addLayout(header_row)

        self.brief_body = QWidget()
        body_layout = QVBoxLayout(self.brief_body)
        body_layout.setContentsMargins(0, 0, 0, 0)

        self.brief_title_input = QLineEdit()
        self.brief_title_input.setPlaceholderText("Meeting subject (e.g. Product demo with Acme Corp)")
        self.brief_title_input.setText(self._brief.get("title", ""))
        self.brief_title_input.textChanged.connect(self._mark_brief_dirty)

        self.brief_content_input = QTextEdit()
        self.brief_content_input.setPlaceholderText(
            "Enter your background before the meeting: who you are, product details, "
            "pricing, talking points, FAQs, constraints…"
        )
        self.brief_content_input.setPlainText(self._brief.get("content", ""))
        self.brief_content_input.setMaximumHeight(140)
        self.brief_content_input.textChanged.connect(self._mark_brief_dirty)

        self.brief_save_btn = QPushButton("Save brief")
        self.brief_save_btn.clicked.connect(self._save_brief)

        body_layout.addWidget(self.brief_title_input)
        body_layout.addWidget(self.brief_content_input)
        body_layout.addWidget(self.brief_save_btn)
        layout.addWidget(self.brief_body)
        return self.brief_group

    def _build_transcript_section(self) -> QWidget:
        wrapper = QWidget()
        layout = QVBoxLayout(wrapper)
        layout.setContentsMargins(12, 8, 12, 8)
        self.transcript_view = TranscriptView(self._your_name())
        layout.addWidget(self.transcript_view)
        return wrapper

    def _build_answer_section(self) -> QGroupBox:
        self.answer_group = QGroupBox("Suggested answer")
        self.answer_group.setVisible(False)
        outer = QVBoxLayout(self.answer_group)

        header = QHBoxLayout()
        header.addWidget(QLabel("Text size"))
        self.answer_font_slider = QSlider(Qt.Orientation.Horizontal)
        self.answer_font_slider.setRange(14, 32)
        self.answer_font_slider.setValue(int(self._settings.get("answer_font_size") or 20))
        self.answer_font_slider.valueChanged.connect(self._on_answer_font_changed)
        header.addWidget(self.answer_font_slider, stretch=1)
        self.copy_btn = QPushButton("Copy")
        self.copy_btn.clicked.connect(self._copy_answer)
        header.addWidget(self.copy_btn)
        outer.addLayout(header)

        self.answer_question_label = QLabel()
        self.answer_question_label.setWordWrap(True)
        self.answer_question_label.setObjectName("answerQuestion")
        outer.addWidget(self.answer_question_label)

        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        scroll.setMaximumHeight(260)
        scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        scroll.setFrameShape(QFrame.Shape.NoFrame)

        body = QWidget()
        body_layout = QVBoxLayout(body)
        body_layout.setContentsMargins(0, 0, 0, 0)

        self.answer_text_label = QLabel()
        self.answer_text_label.setWordWrap(True)
        self.answer_text_label.setObjectName("answerText")
        body_layout.addWidget(self.answer_text_label)

        self.answer_romaji_label = QLabel()
        self.answer_romaji_label.setWordWrap(True)
        self.answer_romaji_label.setObjectName("answerRomaji")
        self.answer_romaji_label.setVisible(False)
        body_layout.addWidget(self.answer_romaji_label)

        scroll.setWidget(body)
        outer.addWidget(scroll)
        return self.answer_group

    def _build_manual_input(self) -> QWidget:
        row = QWidget()
        layout = QHBoxLayout(row)
        layout.setContentsMargins(12, 0, 12, 8)

        self.other_speaker_input = QLineEdit()
        self.other_speaker_input.setPlaceholderText("Speaker")
        self.other_speaker_input.setText("Other")
        self.other_speaker_input.setMaximumWidth(90)

        self.other_text_input = QLineEdit()
        self.other_text_input.setPlaceholderText("Type what someone else said…")
        self.other_text_input.returnPressed.connect(self._add_other_line)

        add_btn = QPushButton("Add")
        add_btn.clicked.connect(self._add_other_line)

        layout.addWidget(self.other_speaker_input)
        layout.addWidget(self.other_text_input, stretch=1)
        layout.addWidget(add_btn)
        return row

    def _build_footer(self) -> QWidget:
        footer = QFrame()
        footer.setObjectName("footer")
        layout = QVBoxLayout(footer)
        layout.setContentsMargins(12, 10, 12, 12)

        controls = QHBoxLayout()
        self.answer_btn = QPushButton("Answer")
        self.answer_btn.setObjectName("answerBtn")
        self.answer_btn.clicked.connect(lambda: self._generate_answer())

        self.start_btn = QPushButton("Start Meeting")
        self.start_btn.setObjectName("primaryBtn")
        self.start_btn.clicked.connect(self._start_listening)

        self.stop_btn = QPushButton("Stop")
        self.stop_btn.setObjectName("dangerBtn")
        self.stop_btn.clicked.connect(self._stop_listening)

        self.clear_btn = QPushButton("Clear")
        self.clear_btn.clicked.connect(self._clear_transcript)

        self.settings_btn = QPushButton("⚙")
        self.settings_btn.setFixedWidth(36)
        self.settings_btn.clicked.connect(self._open_settings)

        controls.addWidget(self.answer_btn)
        controls.addWidget(self.start_btn)
        controls.addWidget(self.stop_btn)
        controls.addWidget(self.clear_btn)
        controls.addWidget(self.settings_btn)
        layout.addLayout(controls)

        identity_row = QHBoxLayout()
        identity_row.addWidget(QLabel("I am:"))
        self.identity_combo = QComboBox()
        self.identity_combo.setEditable(True)
        self.identity_combo.addItem(self._your_name())
        self.identity_combo.currentTextChanged.connect(self._on_identity_changed)
        identity_row.addWidget(self.identity_combo, stretch=1)
        layout.addLayout(identity_row)

        hint = QLabel(
            "Save your brief first. Meeting transcript saves to ~/.voice2text/meetings/. "
            "Answers generate automatically when a customer question is detected."
        )
        hint.setObjectName("hint")
        hint.setWordWrap(True)
        layout.addWidget(hint)
        return footer

    def _toggle_brief(self) -> None:
        visible = self.brief_body.isVisible()
        self.brief_body.setVisible(not visible)
        self.brief_toggle_btn.setText("▸" if visible else "▾")

    def _mark_brief_dirty(self) -> None:
        self._brief_dirty = True
        self._update_brief_status()

    def _update_brief_status(self) -> None:
        if self._brief_dirty:
            self.brief_status_label.setText("Unsaved changes")
            self.brief_status_label.setObjectName("briefUnsaved")
        elif self._brief.get("content", "").strip() and self._brief_saved:
            self.brief_status_label.setText("Saved")
            self.brief_status_label.setObjectName("briefSaved")
        else:
            self.brief_status_label.setText("Not saved")
            self.brief_status_label.setObjectName("briefUnsaved")
        self.brief_status_label.style().unpolish(self.brief_status_label)
        self.brief_status_label.style().polish(self.brief_status_label)

    def _has_valid_brief(self) -> bool:
        content = self.brief_content_input.toPlainText().strip()
        return bool(content) and self._brief_saved and not self._brief_dirty

    def _require_brief(self, action: str) -> bool:
        if self._has_valid_brief():
            return True
        if self.brief_content_input.toPlainText().strip() and self._brief_dirty:
            QMessageBox.warning(self, "Meeting brief", f"Save your meeting brief before you {action}.")
        else:
            QMessageBox.warning(
                self, "Meeting brief", f"Enter and save your meeting brief before you {action}."
            )
        self.brief_body.setVisible(True)
        self.brief_toggle_btn.setText("▾")
        self.brief_content_input.setFocus()
        return False

    def _save_brief(self) -> None:
        title = self.brief_title_input.text().strip()
        content = self.brief_content_input.toPlainText().strip()
        if not content:
            QMessageBox.warning(self, "Meeting brief", "Enter brief content first.")
            return

        import time

        self._brief = {"title": title, "content": content, "updated_at": int(time.time() * 1000)}
        self._store.save_brief(self._brief)
        self._brief_saved = True
        self._brief_dirty = False
        self._update_brief_status()
        self.brief_save_btn.setText("Saved!")
        QTimer.singleShot(1500, lambda: self.brief_save_btn.setText("Save brief"))

    def _set_status(self, text: str, active: bool = False) -> None:
        self.status_label.setText(text)
        self.status_label.setProperty("active", active)
        self.status_label.style().unpolish(self.status_label)
        self.status_label.style().polish(self.status_label)
        self._is_listening = active
        self._update_controls()

    def _update_controls(self) -> None:
        self.start_btn.setEnabled(not self._is_listening)
        self.stop_btn.setEnabled(self._is_listening)

    def _append_transcript(self, speaker: str, text: str) -> None:
        if not text.strip():
            return
        self._transcript.append({"speaker": speaker, "text": text.strip()})
        self.transcript_view.append_line(speaker, text.strip())

    def _add_other_line(self) -> None:
        speaker = self.other_speaker_input.text().strip() or "Other"
        text = self.other_text_input.text().strip()
        if not text:
            return
        self._append_transcript(speaker, text)
        self.other_text_input.clear()

    def _your_name(self) -> str:
        return (self._settings.get("your_speaker_name") or "You").strip() or "You"

    def _is_you(self, speaker: str) -> bool:
        return bool(re.match(f"^{re.escape(self._your_name())}$", speaker.strip(), re.I))

    def _register_speaker(self, speaker: str) -> None:
        if speaker in self._known_speakers:
            return
        self._known_speakers.add(speaker)
        if self.identity_combo.findText(speaker) < 0:
            self.identity_combo.addItem(speaker)

    def _on_identity_changed(self, name: str) -> None:
        name = name.strip() or "You"
        self._settings["your_speaker_name"] = name
        self._store.save_settings(self._settings)
        self.transcript_view.set_your_name(name)

    def _start_listening(self) -> None:
        if not self._require_brief("start"):
            return

        if self._speech_worker and self._speech_worker.isRunning():
            return

        self._known_speakers.clear()
        self._recent_segments.clear()
        self.identity_combo.blockSignals(True)
        self.identity_combo.clear()
        self.identity_combo.addItem(self._your_name())
        self.identity_combo.blockSignals(False)

        self._speech_worker = MultiSpeakerWorker(self._settings)
        self._speech_worker.segment_ready.connect(self._on_segment_ready)
        self._speech_worker.status_changed.connect(self._on_speech_status)
        self._speech_worker.error_occurred.connect(self._on_speech_error)
        self._speech_worker.start()
        self._meeting_logger.start_session()
        session_path = self._meeting_logger.session_path
        session_id = session_path.stem.replace("meeting_", "") if session_path else ""
        self._qa_archive.load()
        self._qa_archive.bind_session(session_id)
        warm_answer_cache(self._settings, self._brief)

        self._set_status("Listening…", True)
        self.brief_body.setVisible(False)
        self.brief_toggle_btn.setText("▸")

    def _stop_listening(self) -> None:
        if self._speech_worker:
            self._speech_worker.stop()
            self._speech_worker.wait(5000)
            self._speech_worker = None
        self._meeting_logger.stop_session()
        self._last_answered_key = ""
        self._set_status("Idle", False)

    def _clear_transcript(self) -> None:
        self._transcript.clear()
        self.transcript_view.clear()
        self.answer_group.setVisible(False)
        self.answer_romaji_label.clear()
        self.answer_romaji_label.setVisible(False)
        self._recent_segments.clear()

    def _normalize_text(self, text: str) -> str:
        return " ".join(text.lower().split())

    def _should_skip_segment(self, speaker: str, text: str) -> bool:
        norm = self._normalize_text(text)
        if not norm:
            return True

        now = time.time()
        self._recent_segments = [
            (sp, tx, ts) for sp, tx, ts in self._recent_segments if now - ts < 8.0
        ]

        for sp, tx, _ in self._recent_segments:
            if sp == speaker and tx == norm:
                return True

        self._recent_segments.append((speaker, norm, now))
        if len(self._recent_segments) > 40:
            self._recent_segments.pop(0)
        return False

    def _on_segment_ready(self, speaker: str, text: str) -> None:
        if self._should_skip_segment(speaker, text):
            return
        self._register_speaker(speaker)
        self._append_transcript(speaker, text)
        self._meeting_logger.append_line(speaker, text)
        self._schedule_auto_answer(speaker, text)

    def _schedule_auto_answer(self, speaker: str, text: str) -> None:
        if self._settings.get("auto_answer", False) is False:
            return
        if self._is_you(speaker):
            return
        locale = resolve_meeting_locale(self._settings)
        if not should_auto_answer(text, locale):
            return
        self._pending_auto_question = {
            "speaker": speaker,
            "question": text.strip(),
            "turnType": "question",
        }
        self._auto_answer_timer.start(0)

    def _run_pending_auto_answer(self) -> None:
        question = self._pending_auto_question
        self._pending_auto_question = None
        if not question:
            return
        key = normalize_for_compare(question["question"])
        if not key or key == self._last_answered_key:
            return
        if self._answer_worker and self._answer_worker.isRunning():
            return
        self._last_answered_key = key
        self._generate_answer(question=question, auto=True)

    def _apply_answer_font_size(self, size: int) -> None:
        px = max(14, min(32, int(size)))
        self.answer_text_label.setStyleSheet(
            f"color: #e8e8f0; font-size: {px}px; font-weight: 500; padding: 4px 0;"
        )
        self.answer_romaji_label.setStyleSheet(
            f"color: #b0bec5; font-size: {max(12, px - 4)}px; font-style: italic; padding: 0 0 4px 0;"
        )

    def _on_answer_font_changed(self, value: int) -> None:
        self._settings["answer_font_size"] = value
        self._store.save_settings(self._settings)
        self._apply_answer_font_size(value)

    def _on_speech_status(self, status: str) -> None:
        active = "idle" not in status.lower()
        self._set_status(status, active)

    def _on_speech_error(self, message: str) -> None:
        if "requires" in message.lower() or "api key" in message.lower():
            self.subtitle_label.setText(message)
            self.subtitle_label.setStyleSheet("color: #ffb74d; font-size: 11px;")
            return
        self.subtitle_label.setText(message)
        self.subtitle_label.setStyleSheet("color: #ef5350; font-size: 11px;")

    def _set_answer_source(self, source: str) -> None:
        base = "Read aloud (romaji)"
        if source == "archive":
            self.answer_group.setTitle(f"{base} · instant archive")
        else:
            self.answer_group.setTitle(base)

    def _display_answer(self, answer: str) -> None:
        locale = resolve_meeting_locale(self._settings)
        if is_japanese_locale(locale):
            sections = parse_answer_sections(answer)
            self.answer_text_label.setText(extract_romaji_for_display(answer) or sections["romaji"] or "")
            self._set_answer_translations(sections)
            return

        self.answer_text_label.setText(answer)
        self.answer_romaji_label.clear()
        self.answer_romaji_label.setVisible(False)

    def _set_answer_translations(self, sections: dict[str, str]) -> None:
        lines = []
        if sections.get("q_en"):
            lines.append(f"They said: {sections['q_en']}")
        if sections.get("ja"):
            lines.append(f"日本語: {sections['ja']}")
        if sections.get("en"):
            lines.append(f"You're saying: {sections['en']}")
        text = "\n\n".join(lines)
        self.answer_romaji_label.setText(text)
        self.answer_romaji_label.setVisible(bool(text))

    def _display_streaming_partial(self, partial: str) -> None:
        locale = resolve_meeting_locale(self._settings)
        if is_japanese_locale(locale):
            sections = parse_answer_sections(partial)
            romaji = extract_streaming_romaji(partial)
            self.answer_text_label.setText(romaji or "…")
            self._set_answer_translations(sections)
            return
        self.answer_text_label.setText(partial)

    def _find_latest_other_question(self) -> dict[str, str] | None:
        return find_latest_answer_target(
            self._transcript,
            your_name=self._your_name(),
            locale=resolve_meeting_locale(self._settings),
        )

    def _generate_answer(self, question: dict[str, str] | None = None, auto: bool = False) -> None:
        if not self._require_brief("generate an answer"):
            return

        if not self._transcript:
            self.answer_group.setVisible(True)
            self.answer_question_label.setText("No transcript yet. Start listening first.")
            self.answer_text_label.setText("")
            return

        if question is None:
            question = self._find_latest_other_question()
        if not question:
            if not auto:
                self.answer_group.setVisible(True)
                self.answer_question_label.setText("No other speaker found in the transcript.")
                self.answer_text_label.setText(
                    "No other speaker detected yet. Ensure meeting audio plays through your speakers."
                )
            return

        self.answer_group.setVisible(True)
        self.answer_question_label.setText(f"{question['speaker']}: {question['question']}")
        self.answer_text_label.setText("")
        self.answer_romaji_label.clear()
        self.answer_romaji_label.setVisible(False)
        self._streaming_buffer = ""

        archived = self._qa_archive.lookup(question["question"])
        if archived and archived.get("entry", {}).get("answer"):
            answer = archived["entry"]["answer"]
            if is_valid_archive_answer(question["question"], answer):
                self._qa_archive.touch_hit(archived["entry"])
                self._qa_archive.record_meeting_question(
                    question["question"], answer, question["speaker"], "archive"
                )
                self._meeting_logger.append_qa(question["question"], answer, "archive")
                self._display_answer(answer)
                self._set_answer_source("archive")
                self.answer_btn.setEnabled(True)
                self.answer_btn.setText("Answer")
                self._last_answered_key = normalize_for_compare(question["question"])
                return

        self.answer_btn.setEnabled(False)
        self.answer_btn.setText("…")

        if self._answer_worker and self._answer_worker.isRunning():
            self._answer_worker.requestInterruption()

        self._answer_gen += 1
        gen = self._answer_gen

        self._answer_worker = AnswerWorker(
            transcript=self._transcript[-10:],
            question=question,
            settings=self._settings,
            brief=self._brief,
        )
        self._answer_worker.chunk_ready.connect(lambda d, g=gen: self._on_answer_chunk(d, g))
        self._answer_worker.finished_ok.connect(
            lambda a, g=gen, q=question: self._on_answer_ok(a, g, q)
        )
        self._answer_worker.finished_error.connect(lambda e, g=gen: self._on_answer_error(e, g))
        self._answer_worker.start()

    def _on_answer_chunk(self, delta: str, gen: int) -> None:
        if gen != self._answer_gen:
            return
        self._streaming_buffer = getattr(self, "_streaming_buffer", "") + delta
        self._display_streaming_partial(self._streaming_buffer)

    def _on_answer_ok(self, answer: str, gen: int, question: dict[str, str] | None = None) -> None:
        if gen != self._answer_gen:
            return
        self._display_answer(answer)
        if question:
            self._qa_archive.save_pair(
                question["question"],
                answer,
                speaker=question.get("speaker", ""),
                source="ai",
            )
            self._meeting_logger.append_qa(question["question"], answer, "ai")
        self._set_answer_source("ai")
        self.answer_btn.setEnabled(True)
        self.answer_btn.setText("Answer")

    def _on_answer_error(self, message: str, gen: int) -> None:
        if gen != self._answer_gen:
            return
        self.answer_text_label.setText(message)
        self.answer_btn.setEnabled(True)
        self.answer_btn.setText("Answer")

    def _copy_answer(self) -> None:
        from PyQt6.QtWidgets import QApplication

        text = self.answer_text_label.text().strip()
        if not text or text in ("Generating answer…", "…"):
            return
        QApplication.clipboard().setText(text)
        self.copy_btn.setText("Copied!")
        QTimer.singleShot(1500, lambda: self.copy_btn.setText("Copy"))

    def _open_settings(self) -> None:
        dialog = SettingsDialog(self._settings, self)
        if dialog.exec():
            self._settings = dialog.get_settings()
            self._store.save_settings(self._settings)
            self.transcript_view.set_your_name(self._your_name())
            if self.identity_combo.findText(self._your_name()) < 0:
                self.identity_combo.insertItem(0, self._your_name())
            self.identity_combo.setCurrentText(self._your_name())

    def closeEvent(self, event) -> None:
        self._stop_listening()
        if self._answer_worker and self._answer_worker.isRunning():
            self._answer_worker.wait(2000)
        super().closeEvent(event)
