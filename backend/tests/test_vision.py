import numpy as np

from gpu.worker import best_mask


def test_two_boxes_cannot_reuse_the_same_mask():
    masks = np.zeros((2, 1, 100, 100), dtype=bool)
    masks[0, 0, 10:45, 10:45] = True
    masks[1, 0, 15:50, 25:60] = True
    box = [0.10, 0.10, 0.45, 0.45]
    assert best_mask(masks[:1], [0.9], box, [masks[0, 0]]) is None
    assert np.array_equal(best_mask(masks, [0.95, 0.8], box, [masks[0, 0]]), masks[1, 0])


def test_match_box_not_largest_score():
    masks = np.zeros((2, 1, 100, 100), dtype=bool)
    masks[0, 0, 10:30, 10:30] = True
    masks[1, 0, 50:70, 50:70] = True
    assert best_mask(masks, [0.96, 0.70], [0.50, 0.50, 0.70, 0.70])[55, 55]
    assert best_mask(masks, [0.96, 0.70], [0.75, 0.75, 0.91, 0.91]) is None
    assert best_mask([], [], [0, 0, 1, 1]) is None


def test_environment_texture_size(monkeypatch):
    from app.config import Settings

    monkeypatch.setenv("ROOMCRAFT_TEXTURE_SIZE", "1024")
    assert Settings(_env_file=None).roomcraft_texture_size == 1024
