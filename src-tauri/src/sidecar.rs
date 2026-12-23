use sha2::{Digest, Sha256};
use std::{
    io::{self, BufRead, BufReader, Read, Write},
    net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream},
    os::windows::{
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
        process::CommandExt,
    },
    path::Path,
    process::{Child, Command, Stdio},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::{WAIT_ABANDONED, WAIT_OBJECT_0},
    System::{
        JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        },
        Threading::{CreateMutexW, WaitForSingleObject, CREATE_NO_WINDOW},
    },
};

pub struct Runtime {
    child: Mutex<Child>,
    _job: OwnedHandle,
    _profile_mutex: OwnedHandle,
}

fn handle(raw: std::os::windows::io::RawHandle) -> io::Result<OwnedHandle> {
    if raw.is_null() {
        Err(io::Error::last_os_error())
    } else {
        Ok(unsafe { OwnedHandle::from_raw_handle(raw) })
    }
}

fn profile_mutex(profile: &Path) -> io::Result<OwnedHandle> {
    let name = profile
        .to_string_lossy()
        .trim_end_matches('\\')
        .to_uppercase();
    let hash = format!("{:X}", Sha256::digest(name.as_bytes()));
    let wide = format!("Global\\OrcaFinancas-{hash}-open")
        .encode_utf16()
        .chain([0])
        .collect::<Vec<_>>();
    let mutex = handle(unsafe { CreateMutexW(std::ptr::null(), 0, wide.as_ptr()) })?;
    match unsafe { WaitForSingleObject(mutex.as_raw_handle(), 0) } {
        WAIT_OBJECT_0 | WAIT_ABANDONED => Ok(mutex),
        _ => Err(io::Error::other(
            "Outra instância já está usando este perfil.",
        )),
    }
}

fn kill_on_close_job() -> io::Result<OwnedHandle> {
    let job = handle(unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) })?;
    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    let ok = unsafe {
        SetInformationJobObject(
            job.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            std::mem::size_of_val(&limits) as u32,
        )
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(job)
}

impl Runtime {
    pub fn start(profile: &Path, sidecar: &Path) -> io::Result<(Self, String)> {
        let profile_mutex = profile_mutex(profile)?;
        let socket = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
        let address = socket.local_addr()?;
        let origin = format!("http://{address}");
        drop(socket);

        let mut random = [0_u8; 32];
        getrandom::fill(&mut random).map_err(|error| io::Error::other(error.to_string()))?;
        let nonce: String = random.iter().map(|byte| format!("{byte:02x}")).collect();
        let job = kill_on_close_job()?;
        let mut child = Command::new(sidecar.join("node.exe"))
            .arg("server.js")
            .current_dir(sidecar)
            .env("HOSTNAME", "127.0.0.1")
            .env("PORT", address.port().to_string())
            .env("DATABASE_PATH", profile.join("finance.db"))
            .env("FINANCE_DESKTOP", "1")
            .env("FINANCE_DESKTOP_ORIGIN", &origin)
            .env("FINANCE_DESKTOP_READY", &nonce)
            .env("NEXT_TELEMETRY_DISABLED", "1")
            .env_remove("NODE_OPTIONS")
            .env_remove("NODE_PATH")
            .env_remove("PLUGGY_CLIENT_ID")
            .env_remove("PLUGGY_CLIENT_SECRET")
            .env_remove("ANTHROPIC_API_KEY")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()?;
        if unsafe { AssignProcessToJobObject(job.as_raw_handle(), child.as_raw_handle()) } == 0 {
            let error = io::Error::last_os_error();
            let _ = child.kill();
            let _ = child.wait();
            return Err(error);
        }

        let deadline = Instant::now() + Duration::from_secs(20);
        loop {
            if child.try_wait()?.is_some() || Instant::now() >= deadline {
                return Err(io::Error::other("O servidor financeiro local não iniciou."));
            }
            if healthy(&address, &nonce) {
                break;
            }
            thread::sleep(Duration::from_millis(100));
        }
        Ok((
            Self {
                child: Mutex::new(child),
                _job: job,
                _profile_mutex: profile_mutex,
            },
            origin,
        ))
    }

    pub fn stop(&self) {
        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn healthy(address: &SocketAddr, nonce: &str) -> bool {
    fn request(address: &SocketAddr, nonce: &str) -> io::Result<bool> {
        let timeout = Duration::from_millis(500);
        let mut stream = TcpStream::connect_timeout(address, timeout)?;
        stream.set_read_timeout(Some(timeout))?;
        stream.set_write_timeout(Some(timeout))?;
        write!(
            stream,
            "GET /api/health HTTP/1.1\r\nHost: {address}\r\nX-Finance-Health: 1\r\nConnection: close\r\n\r\n"
        )?;
        let mut lines = BufReader::new(stream.take(8192)).lines();
        if !lines
            .next()
            .transpose()?
            .is_some_and(|status| status.starts_with("HTTP/1.1 200 "))
        {
            return Ok(false);
        }
        for line in lines {
            let line = line?;
            if line.is_empty() {
                break;
            }
            if line.split_once(':').is_some_and(|(name, value)| {
                name.eq_ignore_ascii_case("x-finance-ready") && value.trim() == nonce
            }) {
                return Ok(true);
            }
        }
        Ok(false)
    }
    request(address, nonce).unwrap_or(false)
}
