// Shared audio engine (ported from Aurora audio_engine.py). rodio is an
// optional cargo feature: without it (or without ALSA) audio is simply off.

#[cfg(feature = "music")]
use rodio::OutputStream;

pub struct AudioEngine {}

impl AudioEngine {
    #[cfg(feature = "music")]
    pub fn new() -> Result<Self, String> {
        let _ = OutputStream::try_default().map_err(|e| e.to_string())?;
        Ok(Self {})
    }

    #[cfg(not(feature = "music"))]
    pub fn new() -> Result<Self, String> {
        Err("audio.disabled".into())
    }
}
