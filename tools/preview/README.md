# 직원허브 가짜 자료 시험판

작업본에서 직원·데스크·실장·원장 화면을 열 수 있는 복사본을 만듦. Python 3.12 이상이 필요함. 시험판 제작에 API 키나 실계정이 필요하지 않으며 입력한 값은 현재 브라우저 페이지 메모리에 저장됨.

작업 폴더 `Z:/09_claude-output/_tmp/hub_ui_shell_20261208`에서 실행함.

```powershell
python tools/preview/build_preview.py --out 'Z:/09_claude-output/_tmp/hub_ui_preview_20261208'
python -m http.server 8739 --bind 127.0.0.1 --directory 'Z:/09_claude-output/_tmp/hub_ui_preview_20261208'
```

- 서버가 실행 중이면 [직원](http://127.0.0.1:8739/hr.html?role=staff), [데스크](http://127.0.0.1:8739/hr.html?role=desk), [실장](http://127.0.0.1:8739/hr.html?role=chief), [원장](http://127.0.0.1:8739/hr.html?role=owner)을 열 수 있음. 화면 맨 위에서도 역할을 바꿀 수 있음.
- 기존 화면을 비교하려면 빌드 명령에 `--shell-off`를 붙임. 새 화면은 같은 명령에서 그 옵션을 빼고 다시 빌드함. 공표 잠금과 저장 실패 표시는 양쪽에 적용됨.
- 「저장 실패 흉내」를 켜고 출퇴근을 제출하면 실패 문구가 뜸. 체크를 풀고 「다시 시도」를 눌러 제출한 뒤 다른 탭에 갔다 돌아와 최신 값이 표시되는지 볼 수 있음.
- 출력 검사에서 식별자나 예상 밖의 파일이 잡히면 파일 내용을 확인하고 별도 빈 폴더에 다시 빌드함. 화면이 멈추거나 깨지면 해당 역할·탭과 브라우저 콘솔을 확인함. 화면을 비교할 때는 1366×768과 390×844로 열고 가로 스크롤과 콘솔 오류를 확인함. 촬영본은 출력 폴더의 `shots/`에 둠.

레이아웃과 첫 화면은 작업본을 사용함. `sample-data.js`에서 가짜 자료를, `mock-supabase.js`에서 가짜 조회·저장 응답을 조정함. `build_preview.py`에서 시험판에 포함할 파일과 식별자 검사를 관리함. 다른 시스템을 추가할 때도 원본·가짜 응답·출력 검사를 각각 확인함.

**재사용 요청문**

> `Z:/09_claude-output/_tmp/hub_ui_shell_20261208`에서 `python tools/preview/build_preview.py --out 'Z:/09_claude-output/_tmp/hub_ui_preview_20261208'`를 실행해 직원허브 가짜 자료 시험판을 갱신해 줘. PC·휴대폰에서 4역할 첫 화면과 저장 실패 후 재시도를 확인하고, 콘솔 오류·가로 스크롤 수치와 캡처 경로를 남겨 줘. 작업 범위는 로컬 시험판임.
