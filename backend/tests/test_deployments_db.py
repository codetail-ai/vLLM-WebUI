import json

from app.db.models import Deployment
from app.deployments.statuses import DeploymentStatus


def test_deployment_roundtrip(make_app):
    app = make_app()
    with app.state.session_factory() as db:
        row = Deployment(
            id="dep1",
            recipe_id="qwen/qwen3-14b",
            variant_name="awq",
            model_path="/tmp/models/qwen/qwen3-14b/awq",
            port=8100,
            served_model_name="Qwen/Qwen3-14B-AWQ",
            engine_overrides=None,
            gpu_indices=json.dumps([0]),
            api_key_encrypted="enc",
            container_id=None,
            container_name="vllm-webui-dep1",
            image_tag="vllm/vllm-openai:v0.26.0",
            status=DeploymentStatus.PENDING,
            error_key=None,
            error_params=None,
            started_at=None,
            created_at=1,
            updated_at=1,
        )
        db.add(row)
        db.commit()
    with app.state.session_factory() as db:
        loaded = db.get(Deployment, "dep1")
        assert loaded.status == "pending"
        assert json.loads(loaded.gpu_indices) == [0]
        assert loaded.engine_overrides is None
        assert loaded.started_at is None
