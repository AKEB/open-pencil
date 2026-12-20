//! The native importer bypasses webview CSP. Check each hop, including redirects.
//! Unconfigured builds keep their existing behaviour. An empty value is local only.
use super::address::{is_public, literal_ip};
use reqwest::Url;

pub const ORIGINS: Option<&str> = option_env!("VITE_MGLABS_MEDIA_ORIGINS");

pub fn allowed(url: &Url, sites: Option<&str>) -> bool {
    let Some(sites) = sites else { return true };
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    let origin = url.origin().ascii_serialization();
    sites.split(',').any(|value| value.trim() == origin)
}

pub fn redirects(
    follow: bool,
    public_only: bool,
    sites: Option<String>,
) -> reqwest::redirect::Policy {
    const MAX_REDIRECTS: usize = 5;
    if !follow {
        return reqwest::redirect::Policy::none();
    }
    if !public_only && sites.is_none() {
        return reqwest::redirect::Policy::limited(MAX_REDIRECTS);
    }
    reqwest::redirect::Policy::custom(move |attempt| {
        if attempt.previous().len() >= MAX_REDIRECTS {
            attempt.error("too many redirects")
        } else if !allowed(attempt.url(), sites.as_deref()) {
            attempt.error("redirect refused by media policy")
        } else if public_only && literal_ip(attempt.url()).is_some_and(|ip| !is_public(ip)) {
            attempt.error("the page redirected to a private network address")
        } else {
            attempt.follow()
        }
    })
}

// The native policy intersects Vite's meta policy. Keep both in sync for
// managed builds. Never interpolate arbitrary build input into directives.
pub fn configure(policy: &mut Option<tauri::utils::config::Csp>, sites: Option<&str>) {
    use tauri::utils::config::{Csp, CspDirectiveSources};
    let (Some(Csp::DirectiveMap(map)), Some(list)) = (policy, sites) else {
        return;
    };
    let mut sources = vec!["'self'".to_owned(), "blob:".to_owned(), "data:".to_owned()];
    for site in list.split(',').map(str::trim) {
        if let Ok(url) = Url::parse(site) {
            if url.scheme() == "https"
                && site == url.origin().ascii_serialization()
                && url.host_str().is_some_and(|h| {
                    h.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b".-".contains(&b))
                })
            {
                sources.push(site.to_owned());
            }
        }
    }
    for key in ["img-src", "media-src", "frame-src"] {
        map.insert(key.to_owned(), CspDirectiveSources::List(sources.clone()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn importer_uses_exact_origins_and_never_accepts_credentials() {
        let allowed_for_team = |value: &str| {
            allowed(
                &Url::parse(value).unwrap(),
                Some("https://media.example, https://docs.example:9443"),
            )
        };
        assert!(allowed_for_team("https://media.example/cover.png"));
        assert!(allowed_for_team("https://docs.example:9443/intro"));
        assert!(!allowed_for_team("https://docs.example/intro"));
        assert!(!allowed_for_team("http://media.example/cover.png"));
        assert!(!allowed_for_team("https://media.example.org/cover.png"));
        assert!(!allowed_for_team("https://test@media.example/cover.png"));
        let photo = Url::parse("https://media.example/cover.png").unwrap();
        assert!(!allowed(&photo, Some("")));
        assert!(allowed(&photo, None));
    }

    #[tokio::test]
    async fn redirect_to_an_unlisted_origin_stops_before_a_second_request() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;
        let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = server.local_addr().unwrap();
        let serve = tokio::spawn(async move {
            let (mut socket, _) = server.accept().await.unwrap();
            let mut buf = [0; 4096];
            let n = socket.read(&mut buf).await.unwrap();
            assert!(n > 0);
            socket.write_all(format!("HTTP/1.1 302 Found\r\nLocation: http://{addr}/blocked.png\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes()).await.unwrap();
            server
        });
        let client = reqwest::Client::builder()
            .no_proxy()
            .timeout(std::time::Duration::from_secs(3))
            .redirect(redirects(
                true,
                false,
                Some("https://media.example".to_owned()),
            ))
            .build()
            .unwrap();
        let err = client
            .get(format!("http://{addr}/start"))
            .send()
            .await
            .unwrap_err();
        assert!(err.is_redirect());
        let server = serve.await.unwrap();
        assert!(
            tokio::time::timeout(std::time::Duration::from_millis(100), server.accept())
                .await
                .is_err()
        );
    }
}
