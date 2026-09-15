# GoatCounter 글 조회수 설정

이 블로그는 GoatCounter의 호스팅 계정을 사용한다. 계정을 대신 만들거나 API 토큰을 저장할 필요는 없다. 설정 전에는 글과 Stack에 `조회수 —`가 표시되고, 조회수 정렬은 비활성화된다.

1. [GoatCounter](https://www.goatcounter.com/)에서 사이트를 생성한다. 선택한 사이트 코드가 `https://<사이트코드>.goatcounter.com`의 앞부분이다. 코드는 공개되어도 되는 사이트 식별자이며, 로그인 암호나 API 토큰이 아니다.
2. 계정 설정에서 **Allow adding visitor counts on your website**를 켠다. 이 옵션은 기본적으로 꺼져 있다. 공개 카운터 API를 허용해야 글과 Stack이 조회수를 읽을 수 있다.
3. `_config.yml`의 `pageviews.goatcounter_code`에 **사이트 코드만** 입력한다. 전체 URL이나 토큰을 입력하지 않는다. 예: `goatcounter_code: "my-blog"`. 공개 저장소에 노출될 값이므로 비밀 값을 넣지 않는다.
4. 프로덕션 빌드를 배포한다. 글 페이지에만 GoatCounter 추적 스크립트가 들어가고, 추적 경로는 조회수 요청 경로 및 실제 글 URL(예: `/2026/09/example.html`)과 정확히 같아야 한다. Stack 목록에서는 각 글의 경로로 카운터를 읽지만 Stack 자체의 조회수를 글 조회수에 합산하지 않는다. 로컬 미리보기와 개발 빌드는 추적하지 않는다.

방문 조회수는 **설정 후 배포된 시점부터** 쌓인다. 과거 방문은 소급되지 않는다. 브라우저 차단이나 GoatCounter의 방문 집계 규칙 때문에 모든 화면 열람이 반드시 1회로 집계되지는 않는다. GoatCounter의 공개 카운터 응답은 서버에서 최대 **4시간 캐시**되므로 대시보드 수치와 화면 수치가 즉시 같지 않을 수 있다. 아직 기록이 없는 경로의 404 응답은 `조회수 0회`로, 그 외 요청 오류는 `조회수 —`로 표시한다. Stack의 조회수 정렬은 모든 글의 유효한 카운터 응답을 받은 뒤 자동으로 활성화된다. 하나라도 실패하면 정렬 옵션은 계속 비활성화된다.

배포 전 점검 예시:

```bash
JEKYLL_ENV=production bundle exec jekyll build
python3 scripts/check_pageviews.py _site --production
```

개발 빌드에서는 `python3 scripts/check_pageviews.py _site --development`로 추적 태그가 없는지 검사한다. 사이트 코드가 아직 빈 값이라면 프로덕션 빌드에서도 추적 태그가 없는 것이 정상이다. 이 검사는 배포된 페이지의 태그·경로·비활성화 상태를 확인할 뿐, GoatCounter 계정 설정이나 실제 방문 집계를 대신 검증하지 않는다.

실제 계정 없이 추적 경로까지 테스트하려면 배포용으로 사용하지 않는 `scripts/fixtures/pageviews.yml`의 가짜 코드를 덮어씌워 별도 디렉터리에 빌드한다:

```bash
JEKYLL_ENV=production bundle exec jekyll build --config _config.yml,scripts/fixtures/pageviews.yml --destination /private/tmp/yg-pageviews-production
python3 scripts/check_pageviews.py /private/tmp/yg-pageviews-production --production
```
