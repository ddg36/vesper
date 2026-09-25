// Music tab (ported from Aurora musica/ + audio_engine.py). rodio is optional:
// built without the `music` cargo feature the tab is simply absent; built
// with it but without an audio device, it lands in BROKEN_FEATURES.

use crate::features::Feature;

#[cfg(feature = "music")]
use rodio::{Decoder, OutputStream, Sink};

pub struct MusicFeature;

impl MusicFeature {
    pub fn new() -> Self {
        Self
    }

    #[cfg(feature = "music")]
    pub fn play(&self, path: &str) -> Result<(), String> {
        let (_stream, handle) = OutputStream::try_default().map_err(|e| e.to_string())?;
        let sink = Sink::try_new(&handle).map_err(|e| e.to_string())?;
        let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
        let source = Decoder::new(std::io::BufReader::new(file)).map_err(|e| e.to_string())?;
        sink.append(source);
        sink.detach();
        Ok(())
    }

    #[cfg(not(feature = "music"))]
    pub fn play(&self, _path: &str) -> Result<(), String> {
        Err("music.disabled".into())
    }
}

impl Feature for MusicFeature {
    fn id(&self) -> &'static str {
        "music"
    }

    fn name(&self) -> &'static str {
        "Music"
    }

    fn init(&mut self) -> Result<(), String> {
        #[cfg(feature = "music")]
        OutputStream::try_default().map_err(|e| e.to_string())?;
        Ok(())
    }
}
