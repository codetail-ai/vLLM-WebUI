from cryptography.fernet import Fernet
from sqlalchemy.orm import Session

from app.db.models import Setting

TOKEN_KEY_SETTING = "download_token_encryption_key"


def _get_or_create_key(db: Session) -> bytes:
    row = db.get(Setting, TOKEN_KEY_SETTING)
    if row is not None:
        return row.value.encode()
    key = Fernet.generate_key()
    db.add(Setting(key=TOKEN_KEY_SETTING, value=key.decode()))
    db.commit()
    return key


def encrypt_token(db: Session, token: str) -> str:
    key = _get_or_create_key(db)
    return Fernet(key).encrypt(token.encode()).decode()


def decrypt_token(db: Session, encrypted: str) -> str:
    key = _get_or_create_key(db)
    return Fernet(key).decrypt(encrypted.encode()).decode()
