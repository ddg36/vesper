// Windows CurrentUser DPAPI in the base64 format used by existing installations.
#[cfg(windows)]
pub async fn dpapi(mode: &str, input: &str) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};

    let (protect, bytes) = match mode {
        "protect" => (true, input.as_bytes().to_vec()),
        "unprotect" => {
            let input = input.trim().trim_start_matches('\u{feff}').trim();
            (false, STANDARD.decode(input).map_err(|_| "secure_store.unavailable")?)
        }
        _ => return Err("secure_store.invalid_mode".into()),
    };
    let worker = tokio::task::spawn_blocking(move || transform(protect, bytes));
    tokio::time::timeout(std::time::Duration::from_secs(12), worker)
        .await.map_err(|_| "secure_store.unavailable")?
        .map_err(|_| "secure_store.unavailable")?
}

#[cfg(windows)]
fn transform(protect: bool, mut bytes: Vec<u8>) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let input = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(bytes.len()).map_err(|_| "secure_store.unavailable")?,
        pbData: bytes.as_mut_ptr(),
    };
    let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
    // DPAPI borrows input for this call and allocates output with LocalAlloc.
    let success = unsafe {
        if protect {
            CryptProtectData(&input, null(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        } else {
            CryptUnprotectData(&input, null_mut(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        }
    };
    if protect {
        clear(&mut bytes);
    }
    if success == 0 || output.pbData.is_null() {
        return Err("secure_store.unavailable".into());
    }
    // The returned blob is owned by this call until LocalFree releases it.
    unsafe {
        let data = std::slice::from_raw_parts_mut(output.pbData, output.cbData as usize);
        let result = if protect {
            Ok(STANDARD.encode(&*data))
        } else {
            let value = std::str::from_utf8(data).map(str::to_owned)
                .map_err(|_| "secure_store.unavailable".into());
            clear(data);
            value
        };
        LocalFree(output.pbData.cast());
        result
    }
}

#[cfg(windows)]
fn clear(bytes: &mut [u8]) {
    for byte in bytes {
        // Keep the wipe when the buffer will be freed immediately afterwards.
        unsafe { std::ptr::write_volatile(byte, 0); }
    }
}

#[cfg(not(windows))]
pub async fn dpapi(_: &str, _: &str) -> Result<String, String> {
    Err("secure_store.windows_only".into())
}
