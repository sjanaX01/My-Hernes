"""Image analysis and media generation for the MyHernes workspace."""

from base64 import b64decode, b64encode
import json
from myhernes.config import option
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from typing import Literal

import httpx
from langchain_core.messages import HumanMessage
from langchain_core.tools import BaseTool, ToolException
from pydantic import BaseModel, ConfigDict, Field

from myhernes.providers.gemini import GeminiProvider
from myhernes.providers.openai import OpenAIProvider
from myhernes.tools.artifacts import store_media_artifact
from myhernes.tools.files import _safe
from myhernes.tools.utils.approved import ApprovedTool
from myhernes.tools.utils.context import require_tool_context
from myhernes.tools.utils.registry import registry
from myhernes.utils.chat_schema import message_text


_IMAGE_FORMATS = {".png": "image/png", ".jpeg": "image/jpeg", ".jpg": "image/jpeg", ".webp": "image/webp"}
_MAX_INPUT = 10 * 1024 * 1024


def _workspace_media(path: str, formats: dict[str, str]) -> tuple[Path, str, bytes]:
    require_tool_context()
    try:
        source = _safe(path)
        mime = formats.get(source.suffix.lower())
        if not mime or not source.is_file():
            raise ToolException("Provide a supported media file from the agent workspace.")
        with source.open("rb") as stream:
            data = stream.read(_MAX_INPUT + 1)
    except OSError:
        raise ToolException("Could not read this workspace file.") from None
    if not 0 < len(data) <= _MAX_INPUT:
        raise ToolException("Provide a nonempty media file of at most 10 MiB.")
    return source, mime, data


class MediaInput(BaseModel):
    model_config = ConfigDict(extra="forbid")


class AnalyzeInput(MediaInput):
    path: str = Field(min_length=1, max_length=512, description="Media file inside the workspace.")
    question: str = Field(default="Describe this media.", min_length=1, max_length=2000)


def _analyze(path, question, formats, kind):
    context = require_tool_context()
    _, mime, data = _workspace_media(path, formats)
    message = HumanMessage(content=[{"type": "text", "text": question},
                                    {"type": kind, "mime_type": mime, "base64": b64encode(data).decode("ascii")}])
    try:
        reply = context.provider.invoke([message], tools=(), reasoning_effort=context.reasoning_effort)
    except Exception:
        raise ToolException("The active model could not analyze this media. Check model support and the file format.") from None
    text = message_text(reply.content).strip()
    if not text:
        raise ToolException("The model returned no analysis.")
    return text


class VisionAnalyzeTool(BaseTool):
    name: str = "vision_analyze"
    description: str = "Analyze a workspace image using the active model. Supports PNG, JPEG, and WebP."
    args_schema: type[BaseModel] = AnalyzeInput

    def _run(self, path: str, question: str = "Describe this media.") -> str:
        return _analyze(path, question, _IMAGE_FORMATS, "image")


class VideoAnalyzeTool(BaseTool):
    name: str = "video_analyze"
    description: str = "Analyze a workspace MP4 or WebM video using the active Gemini model."
    args_schema: type[BaseModel] = AnalyzeInput

    def _run(self, path: str, question: str = "Describe this media.") -> str:
        if require_tool_context().provider.id != "google_genai":
            raise ToolException("Select a Gemini model to analyze video.")
        return _analyze(path, question, {".mp4": "video/mp4", ".webm": "video/webm"}, "file")


def _post_media(url: str, headers: dict, *, limit: int, timeout: int = 55, **kwargs) -> bytes:
    data = bytearray()
    try:
        with httpx.Client(timeout=timeout, follow_redirects=False, trust_env=False) as client:
            with client.stream("POST", url, headers=headers, **kwargs) as response:
                if not response.is_success:
                    raise ToolException(f"The media provider returned HTTP {response.status_code}.")
                for chunk in response.iter_bytes():
                    data.extend(chunk)
                    if len(data) > limit:
                        raise ToolException("The media output exceeds the tool's size limit.")
    except httpx.HTTPError:
        raise ToolException("Could not reach the media provider.") from None
    return bytes(data)


def _media_request(endpoint: str, *, limit: int, **kwargs) -> bytes:
    key = OpenAIProvider.get_api_key()
    if not key:
        raise ToolException("Configure an OpenAI API key for this media tool.")
    return _post_media(f"{OpenAIProvider.base_url}/{endpoint}", {"Authorization": "Bearer " + key}, limit=limit, **kwargs)


class ImageInput(MediaInput):
    prompt: str = Field(min_length=1, max_length=4000, description="Describe the image to generate.")
    size: Literal["1024x1024", "1024x1536", "1536x1024"] = "1024x1024"


class ImageGenerateTool(ApprovedTool):
    name: str = "image_generate"
    description: str = "Generate a downloadable PNG from a text prompt using the configured OpenAI API key."
    args_schema: type[BaseModel] = ImageInput
    approval_timeout: int = 55

    def run_approved(self, prompt: str, size: str = "1024x1024") -> str:
        data = _media_request("images/generations", limit=20 * 1024 * 1024,
                              json={"model": "gpt-image-1", "prompt": prompt, "size": size, "output_format": "png", "n": 1})
        try:
            image = b64decode(json.loads(data)["data"][0]["b64_json"], validate=True)
        except (ValueError, KeyError, IndexError, TypeError):
            raise ToolException("The media provider returned no usable image.") from None
        return store_media_artifact("generated-image.png", image)


class SpeechInput(MediaInput):
    text: str = Field(min_length=1, max_length=3000, description="Text to turn into spoken audio.")


class VideoInput(MediaInput):
    prompt: str = Field(min_length=1, max_length=4000)
    first_frame: str = Field(default="", max_length=512, description="Optional image path inside the workspace.")
    last_frame: str = Field(default="", max_length=512, description="Optional end-frame image path. Requires first_frame.")
    source_video: str = Field(default="", max_length=512, description="Optional workspace MP4 to edit or extend.")
    duration: Literal[3, 4, 5, 6, 7, 8] = 5
    aspect_ratio: Literal["16:9", "9:16"] = "16:9"


class VideoGenerateTool(ApprovedTool):
    name: str = "video_generate"
    description: str = (
        "Generate a downloadable short MP4 using Gemini. Supply a text prompt, optional starting and ending images, "
        "or an existing MP4 to edit or extend. Requires a Gemini API key with video generation access."
    )
    args_schema: type[BaseModel] = VideoInput
    approval_timeout: int = 180

    def run_approved(self, prompt, first_frame="", last_frame="", source_video="", duration=5, aspect_ratio="16:9") -> str:
        key = option("GEMINI_API_KEY") or GeminiProvider.get_api_key()
        if not key:
            raise ToolException("Configure a Gemini API key to generate video.")
        if (last_frame and not first_frame) or (source_video and first_frame):
            raise ToolException("Supply a source video or image frames, and provide a first frame before a last frame.")
        inputs = []
        for path, kind in ((source_video, "video"), (first_frame, "image"), (last_frame, "image")):
            if path:
                _, mime, data = _workspace_media(path, {".mp4": "video/mp4"} if kind == "video" else _IMAGE_FORMATS)
                inputs.append({"type": kind, "mime_type": mime, "data": b64encode(data).decode("ascii")})
        inputs.append({"type": "text", "text": prompt})
        request = {"model": "gemini-omni-1.2-flash", "input": inputs if len(inputs) > 1 else prompt,
                   "response_format": {"type": "video", "duration": f"{duration}s", "aspect_ratio": aspect_ratio}}
        data = _post_media("https://generativelanguage.googleapis.com/v1beta/interactions", {"x-goog-api-key": key},
                           limit=23 * 1024 * 1024, timeout=180, json=request)
        try:
            video = b64decode(json.loads(data)["output_video"]["data"], validate=True)
        except (ValueError, KeyError, TypeError):
            raise ToolException("The media provider returned no usable video.") from None
        return store_media_artifact("generated-video.mp4", video)


class TextToSpeechTool(ApprovedTool):
    name: str = "text_to_speech"
    description: str = "Turn text into a downloadable audio file using Windows speech or the configured OpenAI API."
    args_schema: type[BaseModel] = SpeechInput
    approval_timeout: int = 55

    def run_approved(self, text: str) -> str:
        if sys.platform == "win32":
            import pythoncom
            from win32com.client import Dispatch

            pythoncom.CoInitialize()
            try:
                with TemporaryDirectory() as directory:
                    path = Path(directory) / "speech.wav"
                    stream = Dispatch("SAPI.SpFileStream")
                    speaker = Dispatch("SAPI.SpVoice")
                    stream.Open(str(path), 3, False)
                    try:
                        speaker.AudioOutputStream = stream
                        speaker.Speak(text, 16)  # Treat the input as plain text.
                    finally:
                        stream.Close()
                    return store_media_artifact("speech.wav", path.read_bytes())
            except (OSError, pythoncom.com_error):
                raise ToolException("Windows speech synthesis could not produce audio.") from None
            finally:
                pythoncom.CoUninitialize()
        data = _media_request("audio/speech", limit=16 * 1024 * 1024,
                              json={"model": "gpt-4o-mini-tts", "voice": "alloy", "input": text, "response_format": "mp3"})
        return store_media_artifact("speech.mp3", data)


class TranscribeInput(MediaInput):
    path: str = Field(min_length=1, max_length=512, description="Audio or video file inside the agent workspace.")


class TranscribeTool(ApprovedTool):
    name: str = "audio_transcribe"
    description: str = "Transcribe speech from a workspace MP3, WAV, or MP4 file using the configured OpenAI API key."
    args_schema: type[BaseModel] = TranscribeInput
    approval_timeout: int = 55

    def run_approved(self, path: str) -> str:
        source, mime, data = _workspace_media(path, {".mp3": "audio/mpeg", ".wav": "audio/wav", ".mp4": "video/mp4"})
        output = _media_request("audio/transcriptions", limit=128 * 1024,
                                data={"model": "whisper-1", "response_format": "text"},
                                files={"file": (source.name, data, mime)})
        return output.decode("utf-8", errors="replace")


for tool in (VisionAnalyzeTool(), VideoAnalyzeTool(), ImageGenerateTool(), VideoGenerateTool(), TextToSpeechTool(), TranscribeTool()):
    registry.register(tool)
