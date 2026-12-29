import io

from fastapi.testclient import TestClient
from PIL import Image


def test_edit_revisions_and_browser_isolation(client, project):
    listing = client.get("/api/projects")
    assert listing.json() == []
    assert "HttpOnly" in listing.headers["set-cookie"]
    assert listing.headers["cache-control"] == "private, no-store"
    first = client.post("/api/projects", json=project)
    assert first.status_code == 201
    stamp = first.json()
    assert stamp["revision"] == 1
    url = "/api/projects/" + stamp["id"]
    edited = {**project, "name": "Baru", "revision": 1}
    assert client.put(url, json=edited).json()["revision"] == 2
    assert client.put(url, json=edited).status_code == 409
    assert client.get(url).json()["name"] == "Baru"
    assert client.get("/api/projects").json()[0]["count"] == 1
    other = TestClient(client.app)
    assert other.get("/api/projects").json() == []
    assert other.get(url).status_code == 404
    assert other.put(url, json=edited).status_code == 404
    assert other.delete(url).status_code == 404
    assert client.delete(url).is_success
    assert client.get(url).status_code == 404


def test_reject_bad_writes(client, project):
    url = "/api/projects"
    assert (
        client.post(url, json=project, headers={"Origin": "https://outside.invalid"}).status_code == 403
    )
    assert client.post(url, json={**project, "items": project["items"] * 2}).status_code == 422
    for field in ({"kind": "unknown"}, {"image": "missing"}, {"color": "yellow"}, {"h": -1}):
        invalid = {**project, "items": [{**project["items"][0], **field}]}
        assert client.post(url, json=invalid).status_code == 422
    assert not client.get(url).json()


def test_photo_orientation_metadata_and_access(client, project):
    raw = io.BytesIO()
    im = Image.new("RGB", (110, 80), "blue")
    exif = im.getexif()
    exif[274] = 6
    exif[271] = "private metadata"
    im.save(raw, "JPEG", exif=exif)
    response = client.post("/api/photos", files={"file": ("test.jpg", raw.getvalue())})
    photo = response.json()
    assert (photo["width"], photo["height"]) == (80, 110)
    path = "/api/assets/" + photo["id"]
    assert TestClient(client.app).get(path).status_code == 404
    data = client.get(path)
    assert data.headers["content-type"] == "image/jpeg"
    with Image.open(io.BytesIO(data.content)) as saved:
        assert not saved.getexif()
    project["items"][0]["image"] = photo["id"]
    assert client.post("/api/projects", json=project).status_code == 422
    assert client.delete(path).is_success
    assert client.get(path).status_code == 404


def test_wrong_file_size_or_mime(client):
    for invalid in (b"not an image", b"<html>anything</html>"):
        assert client.post("/api/photos", files={"file": ("test.jpg", invalid)}).status_code == 422
    r = client.post("/api/photos", files={"file": ("oversized.jpg", b"x" * (12 * 1024 * 1024 + 1))})
    assert r.status_code == 413


def test_asset_references_and_cleaning(client, photo, project):
    import hashlib

    store = client.app.state.store
    owner = hashlib.sha256(client.cookies["rc_space"].encode()).hexdigest()
    mask = store.add_asset(owner, "mask", b"test")
    model = store.add_asset(owner, "splat", b"test")
    project["items"][0].update(image=mask, splat=model)
    assert TestClient(client.app).post("/api/projects", json=project).status_code == 422
    pid = client.post("/api/projects", json=project).json()["id"]
    store.clean(age=0)
    assert client.get("/api/assets/" + photo).status_code == 404
    assert client.get("/api/assets/" + mask).content == b"test"
    assert client.get("/api/assets/" + model).content == b"test"
    client.delete("/api/projects/" + pid)
    store.clean(age=0)
    assert client.get("/api/assets/" + mask).status_code == 404
    assert client.get("/api/assets/" + model).status_code == 404
