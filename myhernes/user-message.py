"""Validate inline user content and construct provider-neutral HumanMessages."""
import base64
import binascii
from typing import Annotated, Literal

from langchain_core.messages import HumanMessage
from pydantic import BaseModel, ConfigDict, Field, model_validator

MAX_FILE_BYTES = 10 * 1024 * 1024
MAX_MESSAGE_BYTES = 20 * 1024 * 1024
TEXT_MIMES = {"application/json", "application/xml", "application/javascript", "application/x-yaml"}


def decode_base64(value: str) -> bytes:
    try:
        data = base64.b64decode(value, validate=True)
    except (ValueError, binascii.Error) as exc:
        raise ValueError("Expected valid base64 without a data URL prefix") from exc
    if not data or len(data) > MAX_FILE_BYTES:
        raise ValueError("Files must contain between 1 byte and 10 MiB")
    return data


class InputBlock(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class TextInput(InputBlock):
    type: Literal["text"]
    text: str = Field(min_length=1, max_length=MAX_FILE_BYTES)

    @model_validator(mode="after")
    def nonblank(self):
        if not self.text.strip():
            raise ValueError("Text must not be blank")
        return self


class ImageInput(InputBlock):
    type: Literal["image"]
    mime_type: Literal["image/png", "image/jpeg", "image/webp", "image/gif"]
    base64: str = Field(min_length=1, max_length=4 * ((MAX_FILE_BYTES + 2) // 3))
    filename: str = Field(default="image", min_length=1, max_length=255)

    @model_validator(mode="after")
    def valid_data(self):
        decode_base64(self.base64)
        return self


class FileInput(InputBlock):
    type: Literal["file"]
    filename: str = Field(min_length=1, max_length=255)
    mime_type: str = Field(min_length=1, max_length=100)
    text: str | None = Field(default=None, min_length=1, max_length=MAX_FILE_BYTES)
    base64: str | None = Field(default=None, min_length=1, max_length=4 * ((MAX_FILE_BYTES + 2) // 3))

    @model_validator(mode="after")
    def valid_data(self):
        if (self.text is None) == (self.base64 is None):
            raise ValueError("Supply exactly one of text or base64 for a file")
        data = decode_base64(self.base64) if self.base64 is not None else self.text.encode("utf-8")
        if len(data) > MAX_FILE_BYTES:
            raise ValueError("Files must be at most 10 MiB")
        if self.mime_type == "application/pdf":
            if self.base64 is None or not data.startswith(b"%PDF-"):
                raise ValueError("PDF files require base64 PDF data")
        elif self.mime_type.startswith("text/") or self.mime_type in TEXT_MIMES:
            try:
                data.decode("utf-8")
            except UnicodeDecodeError as exc:
                raise ValueError("Text files must use UTF-8 encoding") from exc
        else:
            raise ValueError("Supported files are UTF-8 text documents and PDFs")
        return self


UserContent = Annotated[TextInput | ImageInput | FileInput, Field(discriminator="type")]


def build_human_message(message_id: str, content: list[UserContent]) -> HumanMessage:
    blocks = []
    display = []
    for part in content:
        if isinstance(part, TextInput):
            block = {"type": "text", "text": part.text}
            blocks.append(block)
            display.append(block)
        else:
            display.append({"type": part.type, "filename": part.filename, "mime_type": part.mime_type})
            if isinstance(part, FileInput) and part.mime_type != "application/pdf":
                text = part.text if part.text is not None else decode_base64(part.base64).decode("utf-8")
                blocks.append({"type": "text", "text": f"File: {part.filename}\n{text}"})
            else:
                blocks.append({
                    "type": part.type, "base64": part.base64, "mime_type": part.mime_type,
                    "extras": {"filename": part.filename},
                })
    return HumanMessage(id=message_id, content=blocks, response_metadata={"user_parts": display})
