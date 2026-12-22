package de.zumpelars.lzhost;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutionException;

/** ML Kit text recognition. The model is part of the app; no picture leaves the phone. */
final class TextReader {

    /** Created with the first picture: loading the model takes a moment. */
    private TextRecognizer recognizer;

    private synchronized TextRecognizer recognizer() {
        if (recognizer == null) recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
        return recognizer;
    }

    /** Waits for the result; not for the main thread. */
    List<String> lines(byte[] jpeg) throws Exception {
        Bitmap picture = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.length);
        if (picture == null) throw new IOException("not a picture");
        List<String> out = new ArrayList<>();
        try {
            Text text = Tasks.await(recognizer().process(InputImage.fromBitmap(picture, 0)));
            for (Text.TextBlock block : text.getTextBlocks()) {
                for (Text.Line line : block.getLines()) out.add(line.getText());
            }
        } catch (ExecutionException e) {
            throw e.getCause() instanceof Exception ? (Exception) e.getCause() : e;
        } finally {
            picture.recycle();
        }
        return out;
    }

    synchronized void close() {
        if (recognizer != null) recognizer.close();
        recognizer = null;
    }
}
