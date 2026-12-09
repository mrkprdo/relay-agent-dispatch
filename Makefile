.PHONY: build package test

test:
	npm test

build:
	npm test
	npm run build

package:
	npm test
	npm run package
