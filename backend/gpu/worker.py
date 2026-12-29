"""Child processes only. The API process never loads torch or holds a CUDA context."""

import argparse
import importlib
import json
from pathlib import Path

import numpy as np
from PIL import Image


def best_mask(masks, scores, box, used=()):
    """SAM 3 can return several instances of one class. Match the Gemini box by overlap."""
    left, top, right, bottom = box
    best = None
    score = 0
    for mask, confidence in zip(masks, scores, strict=True):
        mask = mask.squeeze()
        h, w = mask.shape
        ys, xs = np.nonzero(mask)
        if len(xs) < 48 or np.ptp(xs) < 3 or np.ptp(ys) < 3:
            continue
        x0, y0, x1, y1 = xs.min() / w, ys.min() / h, (xs.max() + 1) / w, (ys.max() + 1) / h
        overlap = max(0, min(x1, right) - max(x0, left)) * max(0, min(y1, bottom) - max(y0, top))
        iou = overlap / ((x1 - x0) * (y1 - y0) + (right - left) * (bottom - top) - overlap)
        rank = iou * (0.7 + 0.3 * float(confidence))
        if iou >= 0.12 and rank > score:
            if any(
                np.count_nonzero(mask & prev) > 0.88 * np.count_nonzero(mask | prev) for prev in used
            ):
                continue
            score, best = rank, mask
    return best


def segment(root, models):
    import torch
    from sam3.model.sam3_image_processor import Sam3Processor
    from sam3.model_builder import build_sam3_image_model

    model = build_sam3_image_model(checkpoint_path=str(models / "sam3" / "sam3.pt"), load_from_HF=False)
    processor = Sam3Processor(model, confidence_threshold=0.24)
    with torch.inference_mode(), torch.autocast("cuda", dtype=torch.bfloat16):
        for case in sorted(root.glob("view-*")):
            source = case / "input"
            image = Image.open(source / "scene.png").convert("RGB")
            state = processor.set_image(image)
            processor.set_text_prompt("floor", state)
            floor = state["masks"].any(dim=0).reshape(image.height, image.width).cpu().numpy()
            objects = json.loads((case / "objects.json").read_text(encoding="utf8"))
            kept = []
            used = []
            (case / "cuts").mkdir(exist_ok=True)
            for index, obj in enumerate(objects):
                l, t, r, b = obj["box"]
                processor.reset_all_prompts(state)
                processor.add_geometric_prompt([(l + r) / 2, (t + b) / 2, r - l, b - t], True, state)
                mask = best_mask(
                    state["masks"].cpu().numpy(),
                    state["scores"].flatten().cpu().tolist(),
                    obj["box"],
                    used,
                )
                if mask is None:
                    continue
                idx = len(kept)
                kept.append(index)
                used.append(mask.copy())
                floor &= ~mask
                alpha = Image.fromarray(mask.astype("uint8") * 255)
                alpha.save(source / f"mask_{idx:03d}.png")
                crop = Image.new("RGBA", image.size)
                crop.paste(image, mask=alpha)
                crop.crop(alpha.getbbox()).save(case / "cuts" / f"{idx:03d}.png")
            Image.fromarray(floor.astype("uint8") * 255).save(source / "floor_mask.png")
            (case / "kept.json").write_text(json.dumps(kept))
            del state


def pipeline(models, resolution):
    import torch
    from trellis2 import models as networks
    from trellis2.modules import image_feature_extractor
    from trellis2.pipelines import Trellis2ImageTo3DPipeline, samplers

    base = models / "trellis2"
    cfg = json.loads((base / "pipeline.json").read_text())["args"]
    names = [
        "shape_slat_flow_model_512",
        "shape_slat_decoder",
        f"tex_slat_flow_model_{resolution}",
        "tex_slat_decoder",
    ]
    if resolution == 1024:
        names.append("shape_slat_flow_model_1024")
    modules = {k: networks.from_pretrained(str(base / cfg["models"][k])) for k in names}
    image = cfg["image_cond_model"]
    encoder = getattr(image_feature_extractor, image["name"])(
        **{**image["args"], "model_name": str(models / "dinov3")}
    )
    options = {}
    for kind in ("shape_slat", "tex_slat"):
        sampler = cfg[kind + "_sampler"]
        options[kind + "_sampler"] = getattr(samplers, sampler["name"])(**sampler["args"])
        options[kind + "_sampler_params"] = sampler["params"]
        options[kind + "_normalization"] = cfg[kind + "_normalization"]
    pipe = Trellis2ImageTo3DPipeline(
        models=modules, image_cond_model=encoder, rembg_model=None, low_vram=True, **options
    )
    pipe._device = torch.device("cuda")
    return pipe


def build_mesh(pipe, cut, voxels, output, resolution, texture):
    import o_voxel
    import torch

    # Run only the local conditioning helpers. The upstream CLI's optional redraw service
    # must never receive photos, tokens or prompts.
    mira = importlib.import_module("3_trellis2_mesh")
    with Image.open(cut) as rgba:
        image = mira.preprocess_image(rgba)
    coords, _, _ = mira.load_coords(voxels)
    torch.manual_seed(42)
    with torch.no_grad():
        cond = pipe.get_cond([image], 512)
        low = pipe.models["shape_slat_flow_model_512"]
        if resolution == 1024:
            high = pipe.get_cond([image], 1024)
            shape, res = pipe.sample_shape_slat_cascade(
                cond, high, low, pipe.models["shape_slat_flow_model_1024"], 512, 1024, coords
            )
            cond = high
            del high
        else:
            shape = pipe.sample_shape_slat(cond, low, coords)
            res = 512
        texture_slat = pipe.sample_tex_slat(
            cond, pipe.models[f"tex_slat_flow_model_{resolution}"], shape
        )
        del cond, coords
        meshes, subs = pipe.decode_shape_slat(shape, res)
        del shape
        attrs = pipe.decode_tex_slat(texture_slat, subs)[0]
        del texture_slat, subs
        mesh = meshes[0]
        torch.cuda.empty_cache()
        mesh.fill_holes()
        mesh.simplify(mira.NVDIFFRAST_FACE_LIMIT)
    glb = o_voxel.postprocess.to_glb(
        vertices=mesh.vertices,
        faces=mesh.faces,
        attr_volume=attrs.feats,
        coords=attrs.coords[:, 1:],
        attr_layout=pipe.pbr_attr_layout,
        voxel_size=1 / res,
        aabb=[[-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]],
        decimation_target=60000,
        texture_size=texture,
        remesh=True,
        remesh_band=1,
        remesh_project=0,
        verbose=False,
    )
    tmp = output.with_suffix(".tmp.glb")
    glb.export(str(tmp), extension_webp=True)
    tmp.replace(output)


def meshes(root, models, resolution, texture):
    import gc

    import torch

    pipe = pipeline(models, resolution)
    for view in sorted(root.glob("view-*")):
        for voxel in sorted((view / "CCM").glob("voxel_coords_*.npy")):
            index = int(voxel.stem.split("_")[-1])
            dest = view / "mesh" / "trellis2" / f"{index:03d}.glb"
            if dest.is_file():
                continue
            dest.parent.mkdir(exist_ok=True, parents=True)
            build_mesh(pipe, view / "cuts" / f"{index:03d}.png", voxel, dest, resolution, texture)
            gc.collect()
            torch.cuda.empty_cache()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("stage", choices=["segment", "meshes"])
    parser.add_argument("root", type=Path)
    parser.add_argument("models", type=Path)
    parser.add_argument("--resolution", type=int, choices=[512, 1024], default=1024)
    parser.add_argument("--texture", type=int, choices=[512, 1024, 2048], default=1024)
    args = parser.parse_args()
    if args.stage == "segment":
        segment(args.root, args.models)
    else:
        meshes(args.root, args.models, args.resolution, args.texture)
