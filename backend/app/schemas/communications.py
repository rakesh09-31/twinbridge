import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

E164_PATTERN = re.compile(r"^\+[1-9]\d{7,14}$")
EMAIL_PATTERN = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


class WhatsAppConnectRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    phone_number: str
    display_name: str = Field(default="WhatsApp", min_length=1, max_length=80)
    consent_granted: bool

    @field_validator("phone_number", mode="before")
    @classmethod
    def validate_phone(cls, value: str) -> str:
        if not isinstance(value, str):
            raise ValueError("Phone number is required.")
        cleaned = value.strip()
        if not E164_PATTERN.match(cleaned):
            raise ValueError("Phone number must be in valid E.164 format (e.g. +919876543210).")
        return cleaned


class WhatsAppSendRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: str
    to_number: str
    body_text: str = Field(min_length=1, max_length=2000)

    @field_validator("to_number", mode="before")
    @classmethod
    def validate_to(cls, value: str) -> str:
        if not isinstance(value, str) or not E164_PATTERN.match(value.strip()):
            raise ValueError("Recipient WhatsApp number must be in valid E.164 format.")
        return value.strip()


class EmailSendRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: str
    recipient_email: str
    subject: str = Field(min_length=2, max_length=200)
    body_text: str = Field(min_length=1, max_length=5000)
    notification_type: Literal["invitation", "project_update", "message_alert", "general"] = "general"

    @field_validator("recipient_email", mode="before")
    @classmethod
    def validate_email(cls, value: str) -> str:
        if not isinstance(value, str):
            raise ValueError("Recipient email is required.")
        cleaned = value.strip().lower()
        if not EMAIL_PATTERN.match(cleaned):
            raise ValueError("Please enter a valid recipient email address.")
        return cleaned


class NotificationPreferencesUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    in_app_enabled: bool = True
    email_enabled: bool = True
    whatsapp_enabled: bool = False
    notify_invitations: bool = True
    notify_project_updates: bool = True
    notify_incoming_messages: bool = True


class VoiceFactConfirmRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    confirmation_status: Literal["confirmed", "rejected"]
