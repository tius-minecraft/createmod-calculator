package pondercapture.mixin;

import com.mojang.blaze3d.vertex.BufferUploader;
import com.mojang.blaze3d.vertex.MeshData;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import pondercapture.SceneCapture;

/** Records direct buffer uploads, including particles that bypass MultiBufferSource. */
@Mixin(value = BufferUploader.class, remap = false)
abstract class BufferUploaderMixin {
    @Inject(method = {"drawWithShader", "draw"}, at = @At("HEAD"), cancellable = true)
    private static void ponderCapture$recordUpload(MeshData mesh, CallbackInfo info) {
        if (SceneCapture.captureImmediate(mesh)) {
            mesh.close();
            info.cancel();
        }
    }
}
