import torch

DEFAULT_LATENT_RATE = 44100.0 / 512.0


class VesperAudioTimeMask:
    """Noise mask over a time range of an audio latent.

    Stock SetLatentNoiseMask reshapes to 4D for image latents, which breaks
    the 1D interpolation comfy.utils.reshape_mask runs on [B, C, T] audio
    latents. This writes noise_mask directly with the shape that one expects.
    """

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "samples": ("LATENT",),
                "start_seconds": ("FLOAT", {"default": 0.0, "min": 0.0, "max": 10000.0, "step": 0.01}),
                "end_seconds": ("FLOAT", {"default": 10.0, "min": 0.0, "max": 10000.0, "step": 0.01}),
                "feather_seconds": ("FLOAT", {"default": 0.5, "min": 0.0, "max": 30.0, "step": 0.01}),
                "latents_per_second": ("FLOAT", {"default": DEFAULT_LATENT_RATE, "min": 1.0, "max": 1000.0, "step": 0.0001}),
                "invert": ("BOOLEAN", {"default": False}),
            }
        }

    RETURN_TYPES = ("LATENT",)
    RETURN_NAMES = ("latent",)
    FUNCTION = "apply"
    CATEGORY = "vesper/forge"

    def apply(self, samples, start_seconds, end_seconds, feather_seconds, latents_per_second, invert):
        latent = samples["samples"]
        frames = int(latent.shape[-1])
        start = max(0, min(frames, int(round(start_seconds * latents_per_second))))
        end = max(start, min(frames, int(round(end_seconds * latents_per_second))))

        mask = torch.zeros((1, 1, frames), dtype=torch.float32)
        mask[..., start:end] = 1.0

        span = end - start
        feather = int(round(feather_seconds * latents_per_second))
        if feather > 0 and span > 1:
            width = max(1, min(feather, span // 2))
            ramp = torch.linspace(0.0, 1.0, width + 2)[1:-1]
            mask[..., start:start + width] *= ramp
            mask[..., end - width:end] *= ramp.flip(0)

        if invert:
            mask = 1.0 - mask

        out = samples.copy()
        out["noise_mask"] = mask
        return (out,)


NODE_CLASS_MAPPINGS = {"VesperAudioTimeMask": VesperAudioTimeMask}
NODE_DISPLAY_NAME_MAPPINGS = {"VesperAudioTimeMask": "Vesper Audio Time Mask"}
