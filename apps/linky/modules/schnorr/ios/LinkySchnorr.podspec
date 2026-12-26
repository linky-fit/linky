Pod::Spec.new do |s|
  s.name           = 'LinkySchnorr'
  s.version        = '1.0.0'
  s.summary        = 'Signs and verifies Nostr events natively.'
  s.author         = 'Linky'
  s.homepage       = 'https://linky.fit'
  s.license        = 'MIT'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'secp256k1'
  s.source_files = '**/*.swift'
end
