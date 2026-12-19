SHELL := powershell.exe
.SHELLFLAGS := -NoProfile -ExecutionPolicy Bypass -Command

.PHONY: start debug build

start:
	npm start

debug:
	$$env:PWDEBUG = '1'; npm run debug

build:
	npm run build
