from app.db.base import Base
from app.models.crypto import decrypt_token, encrypt_token


def test_round_trip(make_app):
    app = make_app()
    Base.metadata.create_all(app.state.engine)
    with app.state.session_factory() as db:
        encrypted = encrypt_token(db, "hf_secret123")
        assert encrypted != "hf_secret123"
        assert decrypt_token(db, encrypted) == "hf_secret123"


def test_key_persists_across_calls(make_app):
    app = make_app()
    Base.metadata.create_all(app.state.engine)
    with app.state.session_factory() as db:
        first = encrypt_token(db, "token-a")
    with app.state.session_factory() as db:
        second_decrypted = decrypt_token(db, first)
    assert second_decrypted == "token-a"
