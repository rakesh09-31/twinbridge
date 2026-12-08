import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


def _clean_filename(value: str) -> str:
    base = value.strip().split("/")[-1].split("\\")[-1]
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", base).lstrip(".")
    return cleaned[:120] or "upload.bin"


class CreateOrGetConversationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: str
    title: str | None = Field(default=None, max_length=200)

    @field_validator("title", mode="before")
    @classmethod
    def clean_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class MessageAttachmentInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    file_name: str = Field(min_length=1, max_length=255)
    file_url: str = Field(min_length=3, max_length=500)
    file_type: str = Field(min_length=1, max_length=120)
    file_size: int = Field(ge=0, le=26214400)

    @field_validator("file_name", mode="before")
    @classmethod
    def sanitize_name(cls, value: str) -> str:
        return _clean_filename(str(value))


class SendMessageRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content: str = Field(min_length=1, max_length=5000)
    message_type: Literal["text", "file"] = "text"
    reply_to_message_id: str | None = None
    attachments: list[MessageAttachmentInput] = Field(default_factory=list, max_length=5)

    @field_validator("content", mode="before")
    @classmethod
    def validate_non_empty_content(cls, value: str) -> str:
        if not isinstance(value, str) or not value.strip():
            raise ValueError("Message content cannot be empty.")
        return value.strip()


class MarkConversationReadRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    last_read_message_id: str | None = None
    ack_type: Literal["delivered", "read"] = "read"
