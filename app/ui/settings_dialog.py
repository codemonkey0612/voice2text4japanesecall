"""Settings dialog for AI provider and speech options."""

from __future__ import annotations

from typing import Any

from PyQt6.QtCore import Qt
from PyQt6.QtWidgets import (
    QCheckBox,
    QComboBox,
    QDialog,
    QDialogButtonBox,
    QFormLayout,
    QGroupBox,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QPushButton,
    QSpinBox,
    QVBoxLayout,
    QWidget,
)

from core.ai import fetch_ollama_models
from core.settings import DEFAULT_SETTINGS

LANGUAGES = [
    ("English (US)", "en-US"),
    ("English (UK)", "en-GB"),
    ("French", "fr-FR"),
    ("German", "de-DE"),
    ("Spanish", "es-ES"),
    ("Portuguese (Brazil)", "pt-BR"),
    ("Japanese", "ja-JP"),
    ("Chinese (Simplified)", "zh-CN"),
]

PRESET_OLLAMA_MODELS = [
    "qwen3:1.7b",
    "qwen3:4b",
    "qwen3:8b",
    "qwen3:14b",
    "qwen2.5:7b",
    "mistral:latest",
    "llama3.2:latest",
    "gemma2:latest",
]


class SettingsDialog(QDialog):
    def __init__(self, settings: dict[str, Any], parent=None) -> None:
        super().__init__(parent)
        self.setWindowTitle("Voice2Text Settings")
        self.setMinimumWidth(480)
        self._settings = dict(settings)

        root = QVBoxLayout(self)

        speech_group = QGroupBox("Speech recognition")
        speech_form = QFormLayout(speech_group)

        self.meeting_locale_combo = QComboBox()
        self.meeting_locale_combo.addItem("English meeting", "en-US")
        self.meeting_locale_combo.addItem("Japanese meeting (with romaji)", "ja-JP")
        self.meeting_locale_combo.currentIndexChanged.connect(self._on_meeting_locale_changed)
        speech_form.addRow("Meeting mode", self.meeting_locale_combo)

        self.show_romaji_check = QCheckBox("Show romaji under Japanese answers")
        self.show_romaji_check.setChecked(True)
        speech_form.addRow("", self.show_romaji_check)

        self.language_combo = QComboBox()
        for label, code in LANGUAGES:
            self.language_combo.addItem(label, code)
        speech_form.addRow("Language", self.language_combo)

        self.mode_combo = QComboBox()
        self.mode_combo.addItem("Video call (mic + meeting audio)", "call")
        self.mode_combo.addItem("In-person group (microphone only)", "in_person")
        speech_form.addRow("Conversation mode", self.mode_combo)

        self.your_name_input = QLineEdit()
        self.your_name_input.setPlaceholderText("You")
        speech_form.addRow("Your speaker label", self.your_name_input)
        root.addWidget(speech_group)

        diarization_group = QGroupBox("Multi-speaker detection")
        diarization_layout = QVBoxLayout(diarization_group)
        diarization_form = QFormLayout()

        self.google_key = QLineEdit()
        self.google_key.setEchoMode(QLineEdit.EchoMode.Password)
        self.google_key.setPlaceholderText("AIza… (optional)")
        diarization_form.addRow("Google STT key", self.google_key)

        self.max_speakers = QSpinBox()
        self.max_speakers.setRange(2, 10)
        self.max_speakers.setValue(6)
        diarization_form.addRow("Max speakers", self.max_speakers)

        diarization_note = QLabel(
            "Optional Google Cloud Speech-to-Text key for multi-speaker transcription. "
            "Without a key, the app falls back to You + Other."
        )
        diarization_note.setWordWrap(True)
        diarization_note.setStyleSheet("color: #888; font-size: 11px;")
        diarization_layout.addLayout(diarization_form)
        diarization_layout.addWidget(diarization_note)
        root.addWidget(diarization_group)

        ai_group = QGroupBox("AI Answer")
        ai_layout = QVBoxLayout(ai_group)
        form = QFormLayout()

        self.provider_combo = QComboBox()
        self.provider_combo.addItem("Anthropic Claude", "anthropic")
        self.provider_combo.addItem("OpenAI", "openai")
        self.provider_combo.addItem("Google Gemini", "gemini")
        self.provider_combo.addItem("Ollama (local)", "ollama")
        self.provider_combo.currentIndexChanged.connect(self._update_provider_visibility)
        form.addRow("Provider", self.provider_combo)

        key_note = QLabel(
            "Enter your own API key for the selected provider. "
            "Keys are stored locally in your settings file and never leave this device."
        )
        key_note.setWordWrap(True)
        key_note.setStyleSheet("color: #888; font-size: 11px;")
        ai_layout.addWidget(key_note)

        self.anthropic_key = QLineEdit()
        self.anthropic_key.setEchoMode(QLineEdit.EchoMode.Password)
        self.anthropic_key.setPlaceholderText("sk-ant-…")
        form.addRow("Anthropic API key", self.anthropic_key)
        self.gemini_key = QLineEdit()
        self.gemini_key.setEchoMode(QLineEdit.EchoMode.Password)
        self.gemini_key.setPlaceholderText("AIza…")
        form.addRow("Gemini API key", self.gemini_key)
        self.openai_key = QLineEdit()
        self.openai_key.setEchoMode(QLineEdit.EchoMode.Password)
        self.openai_key.setPlaceholderText("sk-…")
        form.addRow("OpenAI API key", self.openai_key)

        self.ollama_url = QLineEdit()
        self.ollama_url.setPlaceholderText("http://localhost:11434")
        form.addRow("Ollama URL", self.ollama_url)

        ollama_model_row = QWidget()
        ollama_model_layout = QHBoxLayout(ollama_model_row)
        ollama_model_layout.setContentsMargins(0, 0, 0, 0)
        self.ollama_model = QComboBox()
        self.ollama_model.setEditable(True)
        self.refresh_btn = QPushButton("Refresh")
        self.refresh_btn.clicked.connect(self._refresh_ollama_models)
        ollama_model_layout.addWidget(self.ollama_model, stretch=1)
        ollama_model_layout.addWidget(self.refresh_btn)
        form.addRow("Ollama model", ollama_model_row)

        ai_layout.addLayout(form)
        self.ollama_status = QLabel("")
        self.ollama_status.setWordWrap(True)
        self.ollama_status.setStyleSheet("color: #888; font-size: 11px;")
        ai_layout.addWidget(self.ollama_status)
        root.addWidget(ai_group)

        buttons = QDialogButtonBox(
            QDialogButtonBox.StandardButton.Save | QDialogButtonBox.StandardButton.Cancel
        )
        buttons.accepted.connect(self.accept)
        buttons.rejected.connect(self.reject)
        root.addWidget(buttons)

        self._anthropic_row = form.labelForField(self.anthropic_key)
        self._gemini_row = form.labelForField(self.gemini_key)
        self._openai_row = form.labelForField(self.openai_key)
        self._ollama_url_row = form.labelForField(self.ollama_url)
        self._ollama_model_row = form.labelForField(ollama_model_row)

        self._load_values()
        self._update_provider_visibility()

    def _load_values(self) -> None:
        self.meeting_locale_combo.blockSignals(True)
        meeting_locale = self._settings.get("meeting_locale", DEFAULT_SETTINGS["meeting_locale"])
        for i in range(self.meeting_locale_combo.count()):
            if self.meeting_locale_combo.itemData(i) == meeting_locale:
                self.meeting_locale_combo.setCurrentIndex(i)
                break
        self.meeting_locale_combo.blockSignals(False)

        self.show_romaji_check.setChecked(self._settings.get("show_romaji", True))

        lang = self._settings.get("language", DEFAULT_SETTINGS["language"])
        for i in range(self.language_combo.count()):
            if self.language_combo.itemData(i) == lang:
                self.language_combo.setCurrentIndex(i)
                break

        provider = self._settings.get("ai_provider", "anthropic")
        for i in range(self.provider_combo.count()):
            if self.provider_combo.itemData(i) == provider:
                self.provider_combo.setCurrentIndex(i)
                break

        self.anthropic_key.setText(self._settings.get("anthropic_api_key", ""))
        self.gemini_key.setText(self._settings.get("gemini_api_key", ""))
        self.openai_key.setText(self._settings.get("openai_api_key", ""))
        self.ollama_url.setText(self._settings.get("ollama_url", DEFAULT_SETTINGS["ollama_url"]))

        self.ollama_model.clear()
        for model in PRESET_OLLAMA_MODELS:
            self.ollama_model.addItem(model)
        saved_model = self._settings.get("ollama_model", DEFAULT_SETTINGS["ollama_model"])
        if self.ollama_model.findText(saved_model) < 0:
            self.ollama_model.addItem(saved_model)
        self.ollama_model.setCurrentText(saved_model)

        self.google_key.setText(self._settings.get("google_api_key", ""))
        mode = self._settings.get("conversation_mode", "call")
        for i in range(self.mode_combo.count()):
            if self.mode_combo.itemData(i) == mode:
                self.mode_combo.setCurrentIndex(i)
                break
        self.your_name_input.setText(self._settings.get("your_speaker_name", "You"))
        self.max_speakers.setValue(int(self._settings.get("max_speakers") or 6))

    def _on_meeting_locale_changed(self) -> None:
        locale = self.meeting_locale_combo.currentData()
        if locale == "ja-JP":
            for i in range(self.language_combo.count()):
                if self.language_combo.itemData(i) == "ja-JP":
                    self.language_combo.setCurrentIndex(i)
                    break
            self.show_romaji_check.setChecked(True)

    def _update_provider_visibility(self) -> None:
        provider = self.provider_combo.currentData()
        show_ollama = provider == "ollama"
        self._set_row_visible(self._anthropic_row, self.anthropic_key, provider == "anthropic")
        self._set_row_visible(self._gemini_row, self.gemini_key, provider == "gemini")
        self._set_row_visible(self._openai_row, self.openai_key, provider == "openai")
        self._set_row_visible(self._ollama_url_row, self.ollama_url, show_ollama)
        self._set_row_visible(self._ollama_model_row, self.ollama_model.parent(), show_ollama)
        self.refresh_btn.setVisible(show_ollama)
        self.ollama_status.setVisible(show_ollama)

    @staticmethod
    def _set_row_visible(label, field, visible: bool) -> None:
        if label:
            label.setVisible(visible)
        field.setVisible(visible)

    def _refresh_ollama_models(self) -> None:
        url = self.ollama_url.text().strip() or DEFAULT_SETTINGS["ollama_url"]
        self.refresh_btn.setEnabled(False)
        self.ollama_status.setText("Fetching models from Ollama…")
        try:
            installed = fetch_ollama_models(url)
            current = self.ollama_model.currentText()
            self.ollama_model.clear()
            seen = set()
            for model in PRESET_OLLAMA_MODELS + installed:
                if model and model not in seen:
                    seen.add(model)
                    self.ollama_model.addItem(model)
            if current:
                if self.ollama_model.findText(current) < 0:
                    self.ollama_model.addItem(current)
                self.ollama_model.setCurrentText(current)
            self.ollama_status.setText(
                f"Found {len(installed)} installed model(s)." if installed else "No models found. Run: ollama pull qwen3:4b"
            )
        except Exception as exc:
            self.ollama_status.setText(f"Could not reach Ollama: {exc}")
        finally:
            self.refresh_btn.setEnabled(True)

    def get_settings(self) -> dict[str, Any]:
        meeting_locale = self.meeting_locale_combo.currentData()
        return {
            "meeting_locale": meeting_locale,
            "language": self.language_combo.currentData(),
            "show_romaji": self.show_romaji_check.isChecked(),
            "show_interim": self._settings.get("show_interim", True),
            "conversation_mode": self.mode_combo.currentData(),
            "your_speaker_name": self.your_name_input.text().strip() or "You",
            "google_api_key": self.google_key.text().strip(),
            "max_speakers": self.max_speakers.value(),
            "ai_provider": self.provider_combo.currentData(),
            "anthropic_api_key": self.anthropic_key.text().strip(),
            "gemini_api_key": self.gemini_key.text().strip(),
            "openai_api_key": self.openai_key.text().strip(),
            "ollama_url": self.ollama_url.text().strip() or DEFAULT_SETTINGS["ollama_url"],
            "ollama_model": self.ollama_model.currentText().strip() or DEFAULT_SETTINGS["ollama_model"],
        }

    def accept(self) -> None:
        super().accept()
